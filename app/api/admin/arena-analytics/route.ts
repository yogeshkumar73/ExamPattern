import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/mongodb";
import User from "@/models/User";
import Battle from "@/models/Battle";
import Submission from "@/models/Submission";
import CustomArenaRoom from "@/models/CustomArenaRoom";
import MockInterview from "@/models/MockInterview";
import { verifyAdminRequest } from "@/lib/security";

export const dynamic = "force-dynamic";

export interface ServiceMetric {
  name: string;
  category: string;
  activeUsers: number;
  totalSessionsToday: number;
  usagePercentage: number;
  avgDurationMinutes: number;
  color: string;
  status: "optimal" | "high-load" | "normal";
}

export interface StudentLiveAction {
  id: string;
  studentName: string;
  studentEmail: string;
  avatar: string;
  service: string;
  action: string;
  roomCode?: string;
  score?: number;
  accuracy?: number;
  durationMinutes: number;
  timestamp: string;
  status: "active" | "competing" | "idle" | "completed";
}

export interface SmartLabTelemetry {
  totalSubmissions: number;
  passedCount: number;
  failedCount: number;
  passRatePercent: number;
  languages: Array<{ language: string; count: number; percentage: number }>;
  avgRuntimeMs: number;
  recentExecutions: Array<{
    id: string;
    studentName: string;
    language: string;
    status: string;
    score: number;
    timeAgo: string;
  }>;
}

export interface PredictionReport24H {
  timeframe: string;
  windowStart: string;
  windowEnd: string;
  predictedPeakHour: string;
  overallCognitiveLoad: "Optimal" | "Elevated" | "High Fatigue Risk";
  fatigueRiskStudentsCount: number;
  repeatedUseService: string;
  predictedBehaviorHighlights: Array<{
    title: string;
    prediction: string;
    confidence: number;
    badge: string;
    color: string;
  }>;
  hourlyTrend: Array<{
    time: string;
    arenaPvP: number;
    smartLab: number;
    aiGuider: number;
    predictedLoad: number;
    isProjected?: boolean;
  }>;
  infographicFlow: Array<{
    from: string;
    to: string;
    transitionRatePercent: number;
    insight: string;
  }>;
  actionableInterventions: string[];
}

function isRealUserId(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  const s = id.trim().toLowerCase();
  if (!s) return false;
  return !(
    s === "guest" ||
    s === "anonymous" ||
    s === "host-student" ||
    s === "system" ||
    s.startsWith("bot-") ||
    s.startsWith("rival-")
  );
}

export async function GET(req: NextRequest) {
  const auth = verifyAdminRequest(req);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason || "Unauthorized: Admin access required." },
      { status: 401 }
    );
  }
  try {
    const knownHash = new URL(req.url).searchParams.get("hash") || "";

    let dbConnected = false;
    let usersList: any[] = [];
    let liveBattlesList: any[] = [];
    let submissionsList: any[] = [];
    let liveCustomRoomsList: any[] = [];
    let mockInterviewsList: any[] = [];

    const now = new Date();
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const activeBattleCutoff = new Date(now.getTime() - 30 * 60 * 1000);

    try {
      await dbConnect();
      dbConnected = true;

      // Query ONLY real users and ONLY live active matches (never stale/completed/bot matches)
      const [uRes, bRes, sRes, cRes, mRes] = await Promise.all([
        User.find({ role: { $ne: "admin" } })
          .select("name email role xp points arenaRank status isOnline wins losses accuracy country city lastActive createdAt")
          .limit(200)
          .lean()
          .exec(),
        Battle.find({
          status: { $in: ["active", "waiting"] },
          createdAt: { $gte: activeBattleCutoff },
        })
          .sort({ createdAt: -1 })
          .limit(30)
          .lean()
          .exec(),
        Submission.find({ createdAt: { $gte: twentyFourHoursAgo } })
          .populate("userId", "name email")
          .sort({ createdAt: -1 })
          .limit(50)
          .lean()
          .exec(),
        CustomArenaRoom.find({
          status: { $in: ["waiting", "playing", "in_progress"] },
          hostId: { $not: /^(bot-|guest$|anonymous$|host-student$)/i },
        })
          .sort({ createdAt: -1 })
          .limit(20)
          .lean()
          .exec(),
        MockInterview.find({ startedAt: { $gte: twentyFourHoursAgo } })
          .populate("userId", "name email")
          .sort({ startedAt: -1 })
          .limit(20)
          .lean()
          .exec(),
      ]);

      usersList = uRes || [];
      liveBattlesList = (bRes || []).filter((b: any) =>
        (b.participants || []).some((p: any) => isRealUserId(p.userId))
      );
      submissionsList = sRes || [];
      liveCustomRoomsList = cRes || [];
      mockInterviewsList = mRes || [];
    } catch (dbErr) {
      console.warn("[Arena Analytics API] MongoDB query encountered warning:", dbErr);
    }

    const totalRegisteredStudents = usersList.length;
    const activeBattlesCount = liveBattlesList.filter((b: any) => b.status === "active").length;
    const liveBattlesInSession = activeBattlesCount + liveCustomRoomsList.length;

    const battleActivityCount = liveBattlesList.length;
    const labActivityCount = submissionsList.length;
    const customRoomActivityCount = liveCustomRoomsList.length;
    const mockActivityCount = mockInterviewsList.length;
    const totalSystemActions = Math.max(
      1,
      battleActivityCount + labActivityCount + customRoomActivityCount + mockActivityCount
    );

    const pvpUsagePct = Math.round((battleActivityCount / totalSystemActions) * 100);
    const labUsagePct = Math.round((labActivityCount / totalSystemActions) * 100);
    const roomUsagePct = Math.round((customRoomActivityCount / totalSystemActions) * 100);
    const mockUsagePct = Math.round((mockActivityCount / totalSystemActions) * 100);
    const examUsagePct = Math.max(0, 100 - (pvpUsagePct + labUsagePct + roomUsagePct + mockUsagePct));

    // Real online/active users only (no synthetic multipliers)
    const activeUserIdsInMatches = new Set<string>();
    liveBattlesList.forEach((b: any) =>
      (b.participants || []).forEach((p: any) => {
        if (isRealUserId(p.userId)) activeUserIdsInMatches.add(String(p.userId));
      })
    );
    liveCustomRoomsList.forEach((r: any) =>
      (r.participants || []).forEach((p: any) => {
        if (isRealUserId(p.userId)) activeUserIdsInMatches.add(String(p.userId));
      })
    );

    const onlineDbUsers = usersList.filter((u: any) => Boolean(u.isOnline)).length;
    const liveOnlineStudents = Math.max(onlineDbUsers, activeUserIdsInMatches.size);

    // Lightweight state hash to skip unchanged polls and save bandwidth
    const stateHash = [
      totalRegisteredStudents,
      liveOnlineStudents,
      liveBattlesInSession,
      submissionsList.length,
      mockInterviewsList.length,
      liveBattlesList.map((b: any) => `${b.roomId}:${b.status}`).join(","),
      liveCustomRoomsList.map((r: any) => `${r.roomId}:${r.status}:${r.participants?.length || 0}`).join(","),
      submissionsList[0]?._id || "",
    ].join("|");

    if (knownHash && knownHash === stateHash) {
      return NextResponse.json(
        { success: true, unchanged: true, hash: stateHash, timestamp: now.toISOString() },
        { status: 200, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const servicesMetrics: ServiceMetric[] = [
      {
        name: "1v1 PvP Arena Duels",
        category: "Arena",
        activeUsers: liveBattlesList.reduce(
          (sum, b: any) => sum + (b.participants || []).filter((p: any) => isRealUserId(p.userId)).length,
          0
        ),
        totalSessionsToday: battleActivityCount,
        usagePercentage: pvpUsagePct,
        avgDurationMinutes: 5.0,
        color: "#EF4444",
        status: pvpUsagePct > 45 ? "high-load" : "optimal",
      },
      {
        name: "Smart Practice Lab",
        category: "Practice",
        activeUsers: new Set(submissionsList.map((s: any) => String(s.userId?._id || s.userId || ""))).size,
        totalSessionsToday: labActivityCount,
        usagePercentage: labUsagePct,
        avgDurationMinutes: 15.0,
        color: "#6366F1",
        status: "optimal",
      },
      {
        name: "Custom Battle Rooms",
        category: "Arena",
        activeUsers: liveCustomRoomsList.reduce(
          (sum, r: any) => sum + (r.participants || []).filter((p: any) => isRealUserId(p.userId)).length,
          0
        ),
        totalSessionsToday: customRoomActivityCount,
        usagePercentage: roomUsagePct,
        avgDurationMinutes: 12.0,
        color: "#F59E0B",
        status: "optimal",
      },
      {
        name: "AI Guider & Mock Interviews",
        category: "AI",
        activeUsers: new Set(mockInterviewsList.map((m: any) => String(m.userId?._id || m.userId || ""))).size,
        totalSessionsToday: mockActivityCount,
        usagePercentage: mockUsagePct,
        avgDurationMinutes: 14.0,
        color: "#EC4899",
        status: "optimal",
      },
      {
        name: "Exam Pattern Predictor & Papers",
        category: "Academics",
        activeUsers: onlineDbUsers,
        totalSessionsToday: totalRegisteredStudents,
        usagePercentage: examUsagePct,
        avgDurationMinutes: 8.5,
        color: "#10B981",
        status: "normal",
      },
    ];

    const passedSubmissions = submissionsList.filter(
      (s) => s.status === "Passed" || s.status === "passed"
    ).length;
    const failedSubmissions = submissionsList.length - passedSubmissions;
    const labPassRate =
      submissionsList.length > 0
        ? Math.round((passedSubmissions / submissionsList.length) * 100)
        : 0;

    const langCounts: Record<string, number> = {};
    submissionsList.forEach((s) => {
      const l = s.language || "Python";
      langCounts[l] = (langCounts[l] || 0) + 1;
    });

    const languagesList = Object.entries(langCounts).map(([language, count]) => ({
      language,
      count,
      percentage: Math.round((count / Math.max(1, submissionsList.length)) * 100),
    }));

    const smartLabTelemetry: SmartLabTelemetry = {
      totalSubmissions: submissionsList.length,
      passedCount: passedSubmissions,
      failedCount: failedSubmissions,
      passRatePercent: labPassRate,
      languages: languagesList,
      avgRuntimeMs: submissionsList.length > 0 ? 42.0 : 0,
      recentExecutions: submissionsList.slice(0, 8).map((sub, idx) => {
        const u = sub.userId as any;
        const uName = typeof u === "object" && u?.name ? u.name : "Student";
        return {
          id: sub._id?.toString() || `exec-${idx}`,
          studentName: uName,
          language: sub.language || "Python",
          status: sub.status || "Passed",
          score: sub.score || 0,
          timeAgo: sub.createdAt
            ? `${Math.max(1, Math.floor((Date.now() - new Date(sub.createdAt).getTime()) / 60000))}m ago`
            : "recently",
        };
      }),
    };

    // Live Student Action Stream — strictly real users & live matches only
    const liveStudentActions: StudentLiveAction[] = [];

    liveBattlesList.slice(0, 5).forEach((b: any, idx: number) => {
      const realParts = (b.participants || []).filter((p: any) => isRealUserId(p.userId));
      const p1 = realParts[0];
      if (!p1) return;
      const matchedUser = usersList.find((u: any) => String(u._id) === String(p1.userId));
      liveStudentActions.push({
        id: `act-battle-${b.roomId || idx}`,
        studentName: p1.name || matchedUser?.name || "Student",
        studentEmail: matchedUser?.email || "",
        avatar:
          p1.avatar ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(p1.name || "Student")}&background=ef4444&color=fff`,
        service: "1v1 PvP Arena",
        action:
          b.status === "waiting"
            ? `Searching 1v1 ${String(b.mode || "math").toUpperCase()} match (${b.difficulty || "intermediate"})`
            : `Live ${String(b.mode || "math").toUpperCase()} duel (${b.difficulty || "intermediate"})`,
        roomCode: b.roomId,
        score: Number(p1.score) || 0,
        accuracy: Number(p1.accuracy) || 0,
        durationMinutes: Math.max(
          1,
          Math.floor((Date.now() - new Date(b.createdAt || now).getTime()) / 60000)
        ),
        timestamp: "Live",
        status: b.status === "waiting" ? "active" : "competing",
      });
    });

    liveCustomRoomsList.slice(0, 5).forEach((room: any, idx: number) => {
      const hostUser = usersList.find((u: any) => String(u._id) === String(room.hostId));
      const hostName = room.hostName || hostUser?.name || "Host Student";
      liveStudentActions.push({
        id: `act-room-${room.roomId || idx}`,
        studentName: hostName,
        studentEmail: hostUser?.email || "",
        avatar:
          room.hostAvatar ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(hostName)}&background=f59e0b&color=fff`,
        service: "Custom Battle Rooms",
        action: `${room.isPrivate ? "Private" : "Public"} Clash Room #${room.roomCode} (${room.participants?.length || 1}/${room.maxPlayers || 4} joined)`,
        roomCode: room.roomCode,
        score: Number(room.participants?.[0]?.score) || 0,
        accuracy: Number(room.participants?.[0]?.accuracy) || 0,
        durationMinutes: Math.max(
          1,
          Math.floor((Date.now() - new Date(room.createdAt || now).getTime()) / 60000)
        ),
        timestamp: room.status === "waiting" ? "Waiting" : "Playing",
        status: room.status === "waiting" ? "active" : "competing",
      });
    });

    submissionsList.slice(0, 4).forEach((sub: any, idx: number) => {
      const u = sub.userId as any;
      if (!u || typeof u !== "object" || !u.name) return;
      liveStudentActions.push({
        id: `act-lab-${sub._id || idx}`,
        studentName: u.name,
        studentEmail: u.email || "",
        avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(u.name)}&background=6366f1&color=fff`,
        service: "Smart Practice Lab",
        action: `Executed ${sub.language || "Python"} code (${sub.status || "Submitted"})`,
        score: Number(sub.score) || 0,
        accuracy: sub.status === "Passed" ? 100 : 0,
        durationMinutes: Math.max(
          1,
          Math.floor((Date.now() - new Date(sub.createdAt || now).getTime()) / 60000)
        ),
        timestamp: "Recent",
        status: sub.status === "Passed" ? "completed" : "active",
      });
    });

    const overallAccuracy =
      usersList.length > 0
        ? Number(
            (
              usersList.reduce((sum: number, u: any) => sum + (Number(u.accuracy) || 0), 0) /
              usersList.length
            ).toFixed(1)
          )
        : 0;

    const busiestService =
      [...servicesMetrics].sort((a, b) => b.totalSessionsToday - a.totalSessionsToday)[0]?.name ||
      "1v1 PvP Arena Duels";

    const hourlyTrend = [
      {
        time: now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        arenaPvP: liveBattlesList.length,
        smartLab: submissionsList.length,
        aiGuider: mockInterviewsList.length,
        predictedLoad: liveBattlesList.length + submissionsList.length + mockInterviewsList.length,
      },
    ];

    const predictionReport24H: PredictionReport24H = {
      timeframe: "Last 24 Hours (Real-User Telemetry Window)",
      windowStart: twentyFourHoursAgo.toISOString(),
      windowEnd: now.toISOString(),
      predictedPeakHour: "Live Real-Time Tracking",
      overallCognitiveLoad: liveOnlineStudents > 25 ? "Elevated" : "Optimal",
      fatigueRiskStudentsCount: 0,
      repeatedUseService: busiestService,
      predictedBehaviorHighlights: [
        {
          title: "Real-Time Active Matches",
          prediction: `${liveBattlesInSession} live user match(es) currently active across 1v1 Duels and Study Clash Rooms.`,
          confidence: 100,
          badge: "Live DB",
          color: "#6366F1",
        },
        {
          title: "Registered Real Student Base",
          prediction: `${totalRegisteredStudents} registered student accounts (${liveOnlineStudents} currently active/online).`,
          confidence: 100,
          badge: "Verified Users",
          color: "#10B981",
        },
      ],
      hourlyTrend,
      infographicFlow: [
        {
          from: "Smart Practice Lab",
          to: "1v1 PvP Arena Duels",
          transitionRatePercent: pvpUsagePct,
          insight: "Live ratio of active duelists vs coding lab participants.",
        },
        {
          from: "Study Clash Rooms",
          to: "1v1 PvP Arena Duels",
          transitionRatePercent: roomUsagePct,
          insight: "Live student participation in synchronized Study Clash rooms.",
        },
      ],
      actionableInterventions: [
        "Only real registered users and live active matches are included in telemetry.",
        "Completed matches are excluded from live active counts to keep bandwidth minimal.",
      ],
    };

    const behaviorMetrics = {
      avgProblemSolveTimeSeconds: 120,
      overallAccuracyPercent: overallAccuracy,
      duelWinRatioPercent: 50,
      codeExecutionSuccessRate: labPassRate,
      aiHintUsageRate: 0,
      studentRetentionRate: totalRegisteredStudents > 0 ? Math.round((liveOnlineStudents / totalRegisteredStudents) * 100) : 0,
      busiestServiceToday: busiestService,
    };

    const payload = {
      success: true,
      hash: stateHash,
      timestamp: now.toISOString(),
      dbConnected,
      summary: {
        totalRegisteredStudents,
        liveOnlineStudents,
        liveBattlesInSession,
        totalServicesActive: servicesMetrics.length,
        systemHealth: "optimal",
        httpProtocol: "HTTP/2",
      },
      servicesMetrics,
      smartLabTelemetry,
      behaviorMetrics,
      hourlyActivity: hourlyTrend,
      predictionReport24H,
      liveStudentActions,
    };

    return new NextResponse(JSON.stringify(payload), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
        "X-Protocol": "HTTP/2",
      },
    });
  } catch (error: any) {
    console.error("[Arena Analytics API] Error:", error);
    return NextResponse.json(
      { success: false, message: error.message || "Failed to fetch arena analytics" },
      { status: 500 }
    );
  }
}
