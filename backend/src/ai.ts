import { fileURLToPath } from "node:url"
import grpc from "@grpc/grpc-js"
import protoLoader from "@grpc/proto-loader"
import { repositoryName, type RepositoryContext } from "./github.ts"
import { askAI, type ChatResponse } from "./llm.ts"

const aiTimeout = 35_000

// defaults/arrays: absent protobuf fields decode to "", false and [], so JSON arrays are never missing.
const definition = protoLoader.loadSync(fileURLToPath(new URL("../proto/ai.proto", import.meta.url)), { defaults: true, arrays: true })
const AIService = (grpc.loadPackageDefinition(definition) as any).devpulse.ai.v1.AIService

type AnalyzeRequest = { context: RepositoryContext | null; question: string }

function analyzeHandler(call: grpc.ServerUnaryCall<AnalyzeRequest, ChatResponse>, callback: grpc.sendUnaryData<ChatResponse>) {
  const repository = call.request.context
  const question = call.request.question.trim()
  if (!repository || !repositoryName.test(repository.repository) || !question || Buffer.byteLength(question) > 16 << 10) {
    return callback({ code: grpc.status.INVALID_ARGUMENT, details: "Use owner/repository and provide a question of at most 16 KiB" })
  }
  const pathBytes = repository.files.reduce((sum, path) => sum + Buffer.byteLength(path), 0)
  if (repository.files.length > 1000 || pathBytes > 64 << 10 || Buffer.byteLength(repository.readme) > 64 << 10 || Buffer.byteLength(repository.ref) > 1024) {
    return callback({ code: grpc.status.INVALID_ARGUMENT, details: "Repository context exceeds the supported limits" })
  }
  const cancelled = new AbortController()
  call.on("cancelled", () => cancelled.abort())
  const timeout = AbortSignal.timeout(aiTimeout)
  askAI(repository, question, AbortSignal.any([timeout, cancelled.signal])).then(
    (response) => callback(null, response),
    (error) => {
      if (cancelled.signal.aborted) return callback({ code: grpc.status.CANCELLED, details: "Request cancelled" })
      if (timeout.aborted) return callback({ code: grpc.status.DEADLINE_EXCEEDED, details: "AI provider timed out" })
      console.log(`AI provider error: ${error}`)
      callback({ code: grpc.status.INTERNAL, details: "AI provider could not generate a valid response" })
    },
  )
}

export function serveAI() {
  const address = process.env.AI_GRPC_LISTEN?.trim() || "127.0.0.1:50051"
  const server = new grpc.Server({ "grpc.max_receive_message_length": 256 << 10, "grpc.max_send_message_length": 1 << 20 })
  server.addService(AIService.service, { Analyze: analyzeHandler })
  server.bindAsync(address, grpc.ServerCredentials.createInsecure(), (error) => {
    if (error) {
      console.error(error.message)
      process.exit(1)
    }
    console.log(`DevPulse AI gRPC service listening on ${address}`)
  })
}

export function newAIClient() {
  const address = process.env.AI_GRPC_ADDRESS?.trim() || "127.0.0.1:50051"
  // shortcut: plaintext gRPC is for loopback/private Docker networking, add TLS and authentication before remote hosting.
  const client = new AIService(address, grpc.credentials.createInsecure(), { "grpc.max_receive_message_length": 1 << 20 })
  return (repository: RepositoryContext, question: string, signal: AbortSignal) =>
    new Promise<ChatResponse>((resolve, reject) => {
      const call = client.Analyze({ context: repository, question }, { deadline: Date.now() + aiTimeout }, (error: grpc.ServiceError | null, response: ChatResponse) =>
        error ? reject(error) : resolve({ summary: response.summary, findings: response.findings, recommendations: response.recommendations }),
      )
      signal.addEventListener("abort", () => call.cancel(), { once: true })
    })
}
