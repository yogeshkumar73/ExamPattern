import mongoose from "mongoose";
import { MongoClient } from "mongodb";

declare global {
  // eslint-disable-next-line no-var
  var mongooseCache:
    | {
        conn: typeof mongoose | null;
        promise: Promise<typeof mongoose> | null;
      }
    | undefined;

  // eslint-disable-next-line no-var
  var mongoClient: MongoClient | undefined;
}

const cached = global.mongooseCache ?? {
  conn: null,
  promise: null,
};

global.mongooseCache = cached;

const MONGO_CLIENT_OPTIONS = {
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 20000,
  maxPoolSize: 10,
};

/**
 * MongoDB Native Client (Auth.js)
 */
let clientPromise: Promise<MongoClient> | null = null;

const mongoUri = process.env.MONGODB_URI;
if (mongoUri) {
  if (process.env.NODE_ENV === "development") {
    if (!global.mongoClient) {
      const client = new MongoClient(mongoUri, MONGO_CLIENT_OPTIONS);
      global.mongoClient = client;
      clientPromise = client.connect().catch((err) => {
        global.mongoClient = undefined;
        throw err;
      });
    } else {
      clientPromise = Promise.resolve(global.mongoClient);
    }
  } else {
    const client = new MongoClient(mongoUri, MONGO_CLIENT_OPTIONS);
    clientPromise = client.connect();
  }
}

export async function getMongoClient(): Promise<MongoClient> {
  if (global.mongoClient) {
    return global.mongoClient;
  }

  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error("MONGODB_URI is not defined.");
  }

  const client = new MongoClient(uri, MONGO_CLIENT_OPTIONS);

  global.mongoClient = client;

  clientPromise = client.connect().catch((err) => {
    global.mongoClient = undefined;
    throw err;
  });

  return clientPromise;
}

export { clientPromise };

/**
 * Mongoose Connection
 */
export default async function dbConnect(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }

  // Clear stale cached connection if Mongoose disconnected or is disconnecting
  if (mongoose.connection.readyState === 0 || mongoose.connection.readyState === 3) {
    cached.conn = null;
    if (mongoose.connection.readyState === 0) {
      cached.promise = null;
    }
  }

  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error("MONGODB_URI is not defined.");
  }

  if (!cached.promise) {
    cached.promise = mongoose.connect(uri, {
      bufferCommands: false,
      maxPoolSize: 15,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
      socketTimeoutMS: 20000,
    });
  }

  try {
    cached.conn = await cached.promise;

    console.log("✅ MongoDB Connected");

    return cached.conn;
  } catch (err) {
    cached.conn = null;
    cached.promise = null;

    console.error("❌ MongoDB Connection Error:", err);

    throw err;
  }
}
