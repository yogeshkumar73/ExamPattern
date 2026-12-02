import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';

const ACHIEVEMENTS_CATALOG = [
  { id: 'first_win', name: 'First Blood', description: 'Win your first battle', icon: '⚔️', condition: (u: any) => (u.wins ?? 0) >= 1, xpReward: 100, coinsReward: 50 },
  { id: 'win_10', name: 'Battle Hardened', description: 'Win 10 battles', icon: '🏆', condition: (u: any) => (u.wins ?? 0) >= 10, xpReward: 500, coinsReward: 200 },
  { id: 'win_50', name: 'Arena Champion', description: 'Win 50 battles', icon: '👑', condition: (u: any) => (u.wins ?? 0) >= 50, xpReward: 2000, coinsReward: 1000 },
  { id: 'coding_10', name: 'Coding Champion', description: 'Win 10 coding battles', icon: '💻', condition: (u: any) => (u.gameStats?.coding?.wins ?? 0) >= 10, xpReward: 500, coinsReward: 200 },
  { id: 'math_10', name: 'Math Wizard', description: 'Win 10 math battles', icon: '🔢', condition: (u: any) => (u.gameStats?.math?.wins ?? 0) >= 10, xpReward: 500, coinsReward: 200 },
  { id: 'puzzle_10', name: 'Puzzle Master', description: 'Win 10 puzzle battles', icon: '🧩', condition: (u: any) => (u.gameStats?.puzzle?.wins ?? 0) >= 10, xpReward: 500, coinsReward: 200 },
  { id: 'gk_10', name: 'GK Genius', description: 'Win 10 GK battles', icon: '🌍', condition: (u: any) => (u.gameStats?.gk?.wins ?? 0) >= 10, xpReward: 500, coinsReward: 200 },
  { id: 'prediction_10', name: 'Prediction Expert', description: 'Win 10 prediction battles', icon: '🔮', condition: (u: any) => (u.gameStats?.prediction?.wins ?? 0) >= 10, xpReward: 500, coinsReward: 200 },
  { id: 'color_10', name: 'Chroma Maestro', description: 'Win 10 color battles', icon: '🎨', condition: (u: any) => (u.gameStats?.color?.wins ?? 0) >= 10, xpReward: 500, coinsReward: 200 },
  { id: 'streak_5', name: 'On Fire!', description: 'Win 5 battles in a row', icon: '🔥', condition: (u: any) => (u.currentStreak ?? 0) >= 5, xpReward: 300, coinsReward: 150 },
  { id: 'streak_10', name: 'Unstoppable', description: 'Win 10 battles in a row', icon: '⚡', condition: (u: any) => (u.currentStreak ?? 0) >= 10, xpReward: 1000, coinsReward: 500 },
  { id: 'xp_1000', name: 'XP Hunter', description: 'Earn 1000 XP', icon: '✨', condition: (u: any) => (u.xp ?? 0) >= 1000, xpReward: 100, coinsReward: 50 },
  { id: 'xp_5000', name: 'Smart Lab Legend', description: 'Earn 5000 XP', icon: '🌟', condition: (u: any) => (u.xp ?? 0) >= 5000, xpReward: 2000, coinsReward: 1000 },
  { id: 'accuracy_90', name: 'Sharp Shooter', description: 'Maintain 90%+ accuracy', icon: '🎯', condition: (u: any) => (u.accuracy ?? 0) >= 90, xpReward: 500, coinsReward: 200 },
  { id: 'battles_100', name: 'Veteran', description: 'Play 100 battles', icon: '🛡️', condition: (u: any) => (u.totalBattles ?? 0) >= 100, xpReward: 1000, coinsReward: 500 },
];

const ACHIEVEMENTS_USER_PROJECTION = {
  _id: 1,
  wins: 1,
  xp: 1,
  coins: 1,
  currentStreak: 1,
  accuracy: 1,
  totalBattles: 1,
  gameStats: 1,
  achievements: 1,
  badges: 1,
};

async function findUserForAchievements(userId: string) {
  if (!userId) return null;
  if (mongoose.isValidObjectId(userId)) {
    return User.findById(userId, ACHIEVEMENTS_USER_PROJECTION).maxTimeMS(8000).lean() as Promise<any>;
  }
  return User.findOne(
    { $or: [{ customId: userId }, { email: String(userId).trim().toLowerCase() }] },
    ACHIEVEMENTS_USER_PROJECTION
  )
    .maxTimeMS(8000)
    .lean() as Promise<any>;
}

function buildCatalogResponse(user?: any) {
  const userAchievementIds = new Set(
    (Array.isArray(user?.achievements) ? user.achievements : []).map((a: any) => a?.id).filter(Boolean)
  );

  return ACHIEVEMENTS_CATALOG.map((ach) => ({
    id: ach.id,
    name: ach.name,
    description: ach.description,
    icon: ach.icon,
    xpReward: ach.xpReward,
    coinsReward: ach.coinsReward,
    unlocked: userAchievementIds.has(ach.id),
    eligible: user ? Boolean(ach.condition(user)) : false,
  }));
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({
      achievements: buildCatalogResponse(),
      badges: [],
      unlockedCount: 0,
    });
  }

  try {
    await dbConnect();
    const user = await findUserForAchievements(userId);

    if (!user) {
      return NextResponse.json({
        achievements: buildCatalogResponse(),
        badges: [],
        unlockedCount: 0,
      });
    }

    const result = buildCatalogResponse(user);

    return NextResponse.json({
      achievements: result,
      badges: user.badges || [],
      unlockedCount: result.filter((a) => a.unlocked).length,
    });
  } catch (err: any) {
    console.error('GET /api/arena/achievements error:', err?.message || err);
    return NextResponse.json({ error: err?.message || 'Failed to load achievements' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const body = await req.json();

    if (!body?.userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    const user = await findUserForAchievements(String(body.userId));
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const existingAchievements = Array.isArray(user.achievements) ? user.achievements : [];
    const existingBadges = Array.isArray(user.badges) ? user.badges : [];
    const userAchievementIds = new Set(existingAchievements.map((a: any) => a?.id).filter(Boolean));

    const targetAchievementId = body.achievementId;
    const newlyUnlocked: any[] = [];
    let xpDelta = 0;
    let coinsDelta = 0;
    const newIcons: string[] = [];

    for (const ach of ACHIEVEMENTS_CATALOG) {
      if (targetAchievementId && ach.id !== targetAchievementId) continue;
      if (!userAchievementIds.has(ach.id) && ach.condition(user)) {
        const achItem = {
          id: ach.id,
          name: ach.name,
          description: ach.description,
          icon: ach.icon,
          unlockedAt: new Date(),
          xpReward: ach.xpReward,
          coinsReward: ach.coinsReward,
        };
        newlyUnlocked.push(achItem);
        xpDelta += ach.xpReward;
        coinsDelta += ach.coinsReward;
        if (!existingBadges.includes(ach.icon) && !newIcons.includes(ach.icon)) {
          newIcons.push(ach.icon);
        }
      }
    }

    if (newlyUnlocked.length > 0) {
      const updateOps: Record<string, any> = {
        $push: { achievements: { $each: newlyUnlocked } },
        $inc: { xp: xpDelta, coins: coinsDelta },
      };
      if (newIcons.length > 0) {
        updateOps.$addToSet = { badges: { $each: newIcons } };
      }
      await User.updateOne({ _id: user._id }, updateOps);
    }

    const updatedAchievements = [...existingAchievements, ...newlyUnlocked];
    const updatedBadges = [...existingBadges, ...newIcons];

    return NextResponse.json({
      success: true,
      newlyUnlocked,
      total: updatedAchievements.length,
      achievements: updatedAchievements,
      badges: updatedBadges,
      xp: (user.xp ?? 0) + xpDelta,
      coins: (user.coins ?? 0) + coinsDelta,
    });
  } catch (err: any) {
    console.error('Achievement POST Error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
