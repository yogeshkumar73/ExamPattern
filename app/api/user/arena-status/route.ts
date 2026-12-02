import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';

/**
 * GET /api/user/arena-status - Get current user's arena approval status
 * POST /api/user/arena-status - Request arena access
 */

const SAFE_AVATAR_MAX_CHARS = 32_000;

function buildUserMatch(userId: string) {
  if (mongoose.isValidObjectId(userId)) {
    return { _id: new mongoose.Types.ObjectId(userId) };
  }
  return {
    $or: [
      { customId: userId },
      { email: userId.trim().toLowerCase() },
      { email: userId },
      { username: userId },
    ],
  };
}

// Helper to find user lean summary (avoids transferring multi-MB photoUrl/battleHistory)
async function findUserById(userId: string) {
  const match = buildUserMatch(userId);
  const users = await User.aggregate([
    { $match: match },
    { $limit: 1 },
    {
      $project: {
        name: 1,
        email: 1,
        phone: 1,
        photoUrl: {
          $cond: {
            if: {
              $and: [
                { $eq: [{ $type: "$photoUrl" }, "string"] },
                { $lte: [{ $strLenCP: "$photoUrl" }, SAFE_AVATAR_MAX_CHARS] },
              ],
            },
            then: "$photoUrl",
            else: "",
          },
        },
        bio: 1,
        branch: 1,
        stream: 1,
        course: 1,
        department: 1,
        grade: 1,
        role: 1,
        status: 1,
        profileComplete: 1,
        isLabApproved: 1,
        xp: 1,
        level: 1,
        points: 1,
        coins: 1,
        arenaPoints: 1,
        arenaRank: 1,
        wins: 1,
        losses: 1,
        draws: 1,
        totalBattles: 1,
        winRate: 1,
        accuracy: 1,
        currentStreak: 1,
        bestStreak: 1,
        totalCorrect: 1,
        totalAttempted: 1,
        badges: 1,
        gameStats: 1,
        battleHistory: { $slice: [{ $ifNull: ["$battleHistory", []] }, -10] },
        arenaApprovalStatus: 1,
        arenaApprovalReason: 1,
        arenaApprovedAt: 1,
        arenaRejectedAt: 1,
        arenaAccessRequestedAt: 1,
        arenaAccess: 1,
      },
    },
  ]).option({ maxTimeMS: 8000 });

  return users[0] || null;
}

export async function GET(request: NextRequest) {
  try {
    const userId = request.nextUrl.searchParams.get("userId");

    if (!userId) {
      return NextResponse.json(
        { error: "userId is required" },
        { status: 400 }
      );
    }

    let user: any = null;
    try {
      await dbConnect();
      user = await findUserById(userId);
    } catch (dbErr) {
      console.warn("MongoDB connection failed in arena-status, falling back to mockDb:", dbErr);
    }

    // Fallback: search in mock users if DB lookup failed
    if (!user) {
      const { mockUsers } = await import('@/lib/mockDb');
      user = mockUsers.find((u: any) => u._id === userId || u.email?.toLowerCase() === userId.toLowerCase());
    }

    if (!user) {
      return NextResponse.json(
        { error: "User not found" },
        { status: 404 }
      );
    }

    // Determine suspension and approval state
    const isSuspended = user.status === "Suspended" || user.arenaApprovalStatus === "suspended";
    const approvalStatus = isSuspended
      ? "suspended"
      : (user.arenaApprovalStatus || "approved");

    const isApproved = !isSuspended && (approvalStatus === "approved" || user.role === "admin");

    // Keep arenaAccess synchronized
    const arenaAccess = {
      status: approvalStatus,
      approved: isApproved,
      approvedAt: user.arenaAccess?.approvedAt ?? user.arenaApprovedAt ?? new Date(),
      rejectedAt: user.arenaAccess?.rejectedAt ?? user.arenaRejectedAt ?? null,
      requestedAt: user.arenaAccess?.requestedAt ?? user.arenaAccessRequestedAt ?? new Date(),
      approvedBy: user.arenaAccess?.approvedBy ?? "System",
      rejectionReason: isSuspended
        ? "Account suspended by administrator"
        : (user.arenaAccess?.rejectionReason ?? user.arenaApprovalReason ?? ""),
    };

    return NextResponse.json({
      success: true,
      data: {
        userId: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone ?? "",
        photoUrl: user.photoUrl ?? "",
        bio: user.bio ?? "",
        branch: user.branch ?? "",
        stream: user.stream ?? "",
        course: user.course ?? "",
        department: user.department ?? "",
        grade: user.grade ?? "",
        role: user.role ?? "student",
        status: user.status ?? "Active",

        profileComplete: user.profileComplete ?? false,
        isLabApproved: isSuspended ? false : (user.isLabApproved ?? true),

        xp: user.xp ?? 0,
        level: user.level ?? 1,
        points: user.points ?? 0,
        coins: user.coins ?? 0,

        arenaPoints: user.arenaPoints ?? 1200,
        arenaRank: user.arenaRank ?? "Bronze",

        wins: user.wins ?? 0,
        losses: user.losses ?? 0,
        draws: user.draws ?? 0,
        totalBattles: user.totalBattles ?? 0,

        winRate: user.winRate ?? 0,
        accuracy: user.accuracy ?? 0,

        currentStreak: user.currentStreak ?? 0,
        bestStreak: user.bestStreak ?? 0,

        totalCorrect: user.totalCorrect ?? 0,
        totalAttempted: user.totalAttempted ?? 0,

        badges: user.badges ?? [],
        gameStats: user.gameStats ?? {},
        battleHistory: Array.isArray(user.battleHistory)
          ? user.battleHistory.filter((item: any, idx: number, arr: any[]) => {
              const id = item?.battleId ? String(item.battleId) : '';
              return !id || arr.findIndex((x: any) => String(x?.battleId || '') === id) === idx;
            })
          : [],

        arenaApprovalStatus: approvalStatus,
        arenaApprovalReason: arenaAccess.rejectionReason,
        arenaApprovedAt: user.arenaApprovedAt ?? arenaAccess.approvedAt,
        arenaRejectedAt: user.arenaRejectedAt ?? arenaAccess.rejectedAt,
        arenaAccessRequestedAt: user.arenaAccessRequestedAt ?? arenaAccess.requestedAt,

        arenaAccess,

        isApproved,
        isSuspended,
        isPending: approvalStatus === "pending",
        isRejected: approvalStatus === "rejected",
      },
    });
  } catch (error: any) {
    console.error("Fetch arena status error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch arena status" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const { userId, action } = await request.json();

    if (!userId) {
      return NextResponse.json(
        { error: 'userId is required' },
        { status: 400 }
      );
    }

    if (action !== 'request') {
      return NextResponse.json(
        { error: 'Invalid action. Use "request" to request arena access' },
        { status: 400 }
      );
    }

    let user: any = null;
    try {
      await dbConnect();
      user = await findUserById(userId);
    } catch (dbErr) {
      console.warn("MongoDB connection failed in arena-status request:", dbErr);
    }

    if (!user) {
      // Check if it's a mock user
      const { mockUsers } = await import('@/lib/mockDb');
      const mockUser = mockUsers.find((u: any) => u._id === userId);
      if (mockUser) {
        if (mockUser.status === 'Suspended') {
          return NextResponse.json(
            { error: 'Your account has been suspended by an administrator. Please contact support.' },
            { status: 403 }
          );
        }

        mockUser.arenaApprovalStatus = 'approved';
        mockUser.arenaAccessRequestedAt = new Date().toISOString();
        mockUser.arenaApprovalReason = 'Auto-approved';
        mockUser.arenaApprovedAt = new Date().toISOString();
        mockUser.arenaRejectedAt = null;
        mockUser.arenaAccess = {
          status: 'approved',
          approved: true,
          approvedAt: new Date().toISOString(),
          rejectedAt: null,
        };

        return NextResponse.json({
          success: true,
          message: 'Arena access is approved.',
          data: {
            userId: mockUser._id,
            name: mockUser.name,
            arenaApprovalStatus: mockUser.arenaApprovalStatus,
          },
        });
      }
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Check account suspension
    if (user.status === 'Suspended') {
      return NextResponse.json(
        { error: 'Your account has been suspended by an administrator. Please contact support.' },
        { status: 403 }
      );
    }

    // If already approved, return success
    if (user.arenaApprovalStatus === "approved" && user.arenaAccess?.approved) {
      return NextResponse.json({
        success: true,
        message: "Arena access already approved.",
        data: {
          arenaApprovalStatus: user.arenaApprovalStatus,
          arenaAccess: user.arenaAccess,
        },
      });
    }

    // Auto-approve user upon request (atomic field-only update)
    const now = new Date();
    const nextArenaAccess = {
      status: "approved",
      approved: true,
      approvedAt: now,
      rejectedAt: null,
      requestedAt: now,
      approvedBy: "System (Auto-Approved)",
      rejectionReason: "",
    };

    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          arenaApprovalStatus: "approved",
          isLabApproved: true,
          arenaApprovalReason: "Auto-approved",
          arenaApprovedAt: now,
          arenaApprovedBy: "System (Auto-Approved)",
          arenaRejectedAt: null,
          arenaAccessRequestedAt: now,
          arenaAccess: nextArenaAccess,
        },
      }
    );

    return NextResponse.json({
      success: true,
      message: "Arena access is approved.",
      data: {
        userId: user._id,
        arenaApprovalStatus: "approved",
        arenaAccess: nextArenaAccess,
      },
    });

  } catch (error: any) {
    console.error('Arena request error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to process arena access request' },
      { status: 500 }
    );
  }
}
