import fs from "fs";
import path from "path";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

const PROTO_PATH = path.join(process.cwd(), "proto", "voice.proto");
const DEFAULT_GRPC_TARGET = process.env.VOICE_GRPC_URL || "127.0.0.1:50051";

let cachedClient: any = null;
let serverBootAttempted = false;
let grpcUnavailable = false;

export function hasLocalVoiceStream(targetPeerId: string): boolean {
  const state = (globalThis as any).__auraVoiceGrpcState;
  const entry = state?.streams?.get?.(targetPeerId);
  return Boolean(entry && entry.call && !entry.call.cancelled && !entry.call.destroyed);
}

async function ensureLocalGrpcServer(): Promise<boolean> {
  if (grpcUnavailable) return false;
  if (!fs.existsSync(PROTO_PATH)) {
    grpcUnavailable = true;
    return false;
  }
  if (serverBootAttempted) return true;
  if (process.env.VOICE_GRPC_URL && !process.env.VOICE_GRPC_URL.startsWith("127.0.0.1") && !process.env.VOICE_GRPC_URL.startsWith("localhost")) {
    serverBootAttempted = true;
    return true;
  }

  serverBootAttempted = true;
  try {
    // Lazily ensure local gRPC server is bound (no-op if server.js already bound :50051)
    const mod = await import("../../server/voice-grpc-server.js");
    const startFn = mod.startVoiceGrpcServer || mod.default?.startVoiceGrpcServer;
    if (typeof startFn === "function") {
      await startFn(process.env.VOICE_GRPC_ADDR || "0.0.0.0:50051");
    }
    return true;
  } catch (err) {
    console.warn("[Voice gRPC Client] Local server bootstrap warning:", (err as Error)?.message || err);
    return false;
  }
}

function getClient(): any {
  if (cachedClient) return cachedClient;

  const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
    keepCase: true,
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  const protoDescriptor = grpc.loadPackageDefinition(packageDefinition) as any;
  const VoiceConnectService = protoDescriptor.aura.voice.VoiceConnectService;

  cachedClient = new VoiceConnectService(
    DEFAULT_GRPC_TARGET,
    grpc.credentials.createInsecure()
  );
  return cachedClient;
}

function unaryCall<TReq, TRes>(methodName: string, request: TReq): Promise<TRes> {
  return new Promise(async (resolve, reject) => {
    const ok = await ensureLocalGrpcServer();
    if (!ok) {
      return reject(new Error("gRPC proto unavailable in this runtime"));
    }
    const client = getClient();
    const deadline = new Date(Date.now() + 2500);

    client[methodName](request, { deadline }, (err: grpc.ServiceError | null, response: TRes) => {
      if (err) {
        return reject(err);
      }
      resolve(response);
    });
  });
}

export interface GrpcPeerInfo {
  id: string;
  user_id: string;
  name: string;
  avatar: string;
  rank: string;
  is_muted: boolean;
  is_speaking: boolean;
  speaking_level: number;
}

export interface GrpcCustomRoom {
  id: string;
  name: string;
  desc: string;
  emoji: string;
  created_by: string;
  created_at: number;
}

export async function grpcJoinRoom(req: {
  room_id: string;
  peer_id: string;
  user_id: string;
  name?: string;
  avatar?: string;
  rank?: string;
  is_muted?: boolean;
}) {
  return unaryCall<typeof req, { success: boolean; room_id: string; peer_id: string; peers: GrpcPeerInfo[]; error: string }>(
    "JoinRoom",
    req
  );
}

export async function grpcLeaveRoom(req: { room_id?: string; peer_id: string; user_id?: string }) {
  return unaryCall<typeof req, { success: boolean }>("LeaveRoom", req);
}

export async function grpcSendSignal(req: {
  room_id: string;
  from_id: string;
  target_id: string;
  type: string;
  payload_json: string;
}) {
  return unaryCall<typeof req, { success: boolean; error: string }>("SendSignal", req);
}

export async function grpcPollSignals(req: { room_id: string; peer_id: string }) {
  return unaryCall<
    typeof req,
    { success: boolean; peers: GrpcPeerInfo[]; signals: Array<{ from_id: string; type: string; payload_json: string }> }
  >("PollSignals", req);
}

export async function grpcGetRoomCounts() {
  return unaryCall<{}, { success: boolean; counts: Record<string, number>; custom_rooms: GrpcCustomRoom[] }>(
    "GetRoomCounts",
    {}
  );
}

export async function grpcCreateCustomRoom(room: GrpcCustomRoom) {
  return unaryCall<{ room: GrpcCustomRoom }, { success: boolean; room: GrpcCustomRoom; error: string }>(
    "CreateCustomRoom",
    { room }
  );
}

export async function grpcUpdatePeerState(req: {
  room_id: string;
  peer_id: string;
  is_muted?: boolean;
  is_speaking?: boolean;
  speaking_level?: number;
  has_muted?: boolean;
  has_speaking?: boolean;
}) {
  return unaryCall<typeof req, { success: boolean; error: string }>("UpdatePeerState", req);
}

export async function grpcPing(sent_at: number) {
  return unaryCall<{ sent_at: number }, { sent_at: number; server_time: number }>("Ping", { sent_at });
}

export async function openGrpcSignalStream(room_id: string, peer_id: string): Promise<grpc.ClientReadableStream<any> | null> {
  const ok = await ensureLocalGrpcServer();
  if (!ok) return null;
  const client = getClient();
  return client.StreamSignals({ room_id, peer_id }) as grpc.ClientReadableStream<any>;
}
