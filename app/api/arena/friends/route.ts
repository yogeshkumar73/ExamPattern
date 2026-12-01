import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import Notification from '@/models/Notification';
import { createNotification, markNotificationRead, deleteNotification } from '@/lib/services/notificationService';
import type { FriendActionPayload } from '@/lib/types/social';

function parseIds(ids: any[]) {
  if (!Array.isArray(ids)) return { validObjectIds: [], stringIds: [] };
  const validObjectIds: mongoose.Types.ObjectId[] = [];
  const stringIds: string[] = [];

  for (const item of ids) {
    if (!item) continue;
    const s = String(item).trim();
    if (mongoose.isValidObjectId(s)) {
      validObjectIds.push(new mongoose.Types.ObjectId(s));
    } else {
      stringIds.push(s);
    }
  }
  return { validObjectIds, stringIds };
}

async function findUser(id: string) {
  if (!id) return null;
  try {
    if (mongoose.isValidObjectId(id)) {
      const u = await User.findById(id);
      if (u) return u;
    }
    return await User.findOne({ $or: [{ customId: id }, { email: id }, { name: id }] });
  } catch {
    return null;
  }
}

function computeFriendsStateHash(friends: any[], requests: any[], duelChallenges: any[]): string {
  const fKey = friends.map((f: any) => `${f._id}:${f.isOnline ? 1 : 0}:${f.city || ''}:${f.countryCode || ''}`).join(',');
  const rKey = requests.map((r: any) => String(r._id)).join(',');
  const dKey = duelChallenges.map((d: any) => String(d._id)).join(',');
  return `${friends.length}:${requests.length}:${duelChallenges.length}|${fKey}|${rKey}|${dKey}`;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const knownHash = searchParams.get('hash');

    if (!userId) {
      return NextResponse.json({ friends: [], requests: [], duelChallenges: [] }, { status: 200 });
    }

    try {
      await dbConnect();
    } catch (connErr) {
      console.warn("MongoDB connection failed in friends GET:", connErr);
      return NextResponse.json({ friends: [], requests: [], duelChallenges: [] }, { status: 200 });
    }

    const user = await findUser(userId);
    if (!user) {
      return NextResponse.json({ friends: [], requests: [], duelChallenges: [] }, { status: 200 });
    }

    // Safely parse friends and requests IDs to prevent Mongoose CastErrors
    const { validObjectIds: friendObjIds, stringIds: friendStrIds } = parseIds(user.friends || []);
    const { validObjectIds: reqObjIds, stringIds: reqStrIds } = parseIds(user.friendRequests || []);

    const publicFriendProjection = {
      name: 1,
      photoUrl: 1,
      arenaRank: 1,
      level: 1,
      isOnline: 1,
      status: 1,
      country: 1,
      countryCode: 1,
      city: 1,
      region: 1,
      locationFormatted: 1,
      isLocationVerified: 1,
      stream: 1,
      course: 1,
      branch: 1,
      wins: 1,
      losses: 1,
      xp: 1,
      arenaPoints: 1,
      elo: 1,
      badges: 1,
      currentStreak: 1,
      accuracy: 1,
      bio: 1,
      gender: 1,
    };

    let friends: any[] = [];
    if (friendObjIds.length > 0 || friendStrIds.length > 0) {
      const orClauses: any[] = [];
      if (friendObjIds.length > 0) orClauses.push({ _id: { $in: friendObjIds } });
      if (friendStrIds.length > 0) {
        orClauses.push({ customId: { $in: friendStrIds } });
        orClauses.push({ email: { $in: friendStrIds } });
        orClauses.push({ name: { $in: friendStrIds } });
      }
      try {
        friends = await User.find({ $or: orClauses }, publicFriendProjection).lean();
      } catch (fErr) {
        console.warn("Error fetching friends list:", fErr);
      }
    }

    let requests: any[] = [];
    if (reqObjIds.length > 0 || reqStrIds.length > 0) {
      const orClauses: any[] = [];
      if (reqObjIds.length > 0) orClauses.push({ _id: { $in: reqObjIds } });
      if (reqStrIds.length > 0) {
        orClauses.push({ customId: { $in: reqStrIds } });
        orClauses.push({ email: { $in: reqStrIds } });
        orClauses.push({ name: { $in: reqStrIds } });
      }
      try {
        requests = await User.find({ $or: orClauses }, publicFriendProjection).lean();
      } catch (rErr) {
        console.warn("Error fetching friend requests:", rErr);
      }
    }

    // Fetch incoming unread duel challenges
    let duelChallenges: any[] = [];
    try {
      const recipientConditions: any[] = [];
      if (user._id) recipientConditions.push({ userId: String(user._id) });
      if (userId) recipientConditions.push({ userId: String(userId) });
      if (user.email) recipientConditions.push({ recipientEmail: user.email });

      if (recipientConditions.length > 0) {
        const rawChallenges = await Notification.find({
          $or: recipientConditions,
          category: 'battle_challenge',
          isRead: false,
        }).sort({ createdAt: -1 }).limit(10).lean();

        duelChallenges = (rawChallenges || []).map((chal: any) => {
          const urlParams = new URLSearchParams((chal.actionUrl || '').split('?')[1] || '');
          return {
            ...chal,
            duelId: urlParams.get('duelId') || '',
            mode: urlParams.get('mode') || 'math',
            difficulty: urlParams.get('difficulty') || 'intermediate',
            challengerName: urlParams.get('challengerName') || chal.senderName,
            challengerPhotoUrl: chal.senderPhotoUrl,
          };
        });
      }
    } catch (notifErr) {
      console.warn("Notification query skipped:", notifErr);
    }

    const currentHash = computeFriendsStateHash(friends, requests, duelChallenges);
    if (knownHash && knownHash === currentHash) {
      return NextResponse.json(
        { success: true, unchanged: true, hash: currentHash },
        { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    return NextResponse.json(
      { friends, requests, duelChallenges, hash: currentHash },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    console.error("GET /api/arena/friends error:", err);
    return NextResponse.json({ friends: [], requests: [], duelChallenges: [] }, { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const body: FriendActionPayload = await req.json();
    const { action, userId, friendId, notificationId } = body;

    if (!userId || !friendId) {
      return NextResponse.json({ error: 'userId and friendId required' }, { status: 400 });
    }

    const user = (await findUser(userId)) || { _id: userId, name: body.userName || 'Student', email: body.userEmail || '', photoUrl: '' };
    const friend = (await findUser(friendId)) || { _id: friendId, name: body.friendName || 'Friend', email: body.friendEmail || '', photoUrl: '' };

    const canonicalUserId = String(user._id);
    const canonicalFriendId = String(friend._id);

    // Handle 1v1 Battle Arena Duel Challenge
    if (action === 'challenge' || action === 'duel') {
      const mode = body.mode || 'math';
      const difficulty = body.difficulty || 'intermediate';
      const activeDuelId = body.duelId || `duel-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

      const modeLabels: Record<string, string> = {
        coding: 'Coding Battle',
        puzzle: 'Puzzle Battle',
        math: 'Math Battle',
        gk: 'GK Battle',
        prediction: 'Prediction Game',
        color: 'Color Match Battle',
        mixed: 'Mixed Mode',
      };
      const modeLabel = modeLabels[mode] || mode.toUpperCase();
      const diffLabel = difficulty.charAt(0).toUpperCase() + difficulty.slice(1);

      const actionUrl = `/?step=arena&tab=friends&duel=1&duelId=${activeDuelId}&mode=${mode}&difficulty=${difficulty}&challengerId=${canonicalUserId}&challengerName=${encodeURIComponent(user.name || 'Friend')}`;

      const notification = await createNotification({
        userId: canonicalFriendId,
        recipientEmail: friend.email || '',
        recipientName: friend.name || '',
        senderId: canonicalUserId,
        senderName: user.name || 'Aura Player',
        senderPhotoUrl: user.photoUrl || (user as any).avatar || '',
        senderEmail: user.email || '',
        title: `⚔️ 1v1 Duel: ${user.name || 'Friend'} [${modeLabel}]`,
        message: `Challenged you to a 1v1 ${modeLabel} (${diffLabel}). Tap to accept and battle!`,
        category: 'battle_challenge',
        priority: 'high',
        actionUrl,
      });

      return NextResponse.json({
        success: true,
        message: `Challenge request successfully sent to ${friend.name}!`,
        notification,
        duelId: activeDuelId,
        mode,
        difficulty,
      });
    }

    if (action === 'accept_duel') {
      if (notificationId) {
        await markNotificationRead(notificationId).catch(() => {});
      }
      return NextResponse.json({ success: true, message: 'Duel accepted' });
    }

    if (action === 'decline_duel') {
      if (notificationId) {
        await deleteNotification(notificationId).catch(() => {});
      }
      return NextResponse.json({ success: true, message: 'Duel declined' });
    }

    if (action === 'request') {
      if (canonicalUserId === canonicalFriendId || String(userId) === String(friendId)) {
        return NextResponse.json({ error: 'Cannot send a friend request to yourself' }, { status: 400 });
      }

      if (!friend.friendRequests) friend.friendRequests = [];
      if (!friend.friends) friend.friends = [];

      const existingFriends = friend.friends.map(String);
      if (existingFriends.includes(canonicalUserId) || existingFriends.includes(String(userId))) {
        return NextResponse.json({ error: 'Already connected as friends' }, { status: 400 });
      }

      const existingReqs = friend.friendRequests.map(String);
      if (existingReqs.includes(canonicalUserId) || existingReqs.includes(String(userId))) {
        return NextResponse.json({ error: 'Request already sent' }, { status: 400 });
      }

      friend.friendRequests.push(canonicalUserId);
      if (typeof friend.save === 'function') await friend.save();

      // Remove stale duplicate friend_request notification from the same sender, then create fresh notification
      await Notification.deleteMany({
        userId: canonicalFriendId,
        senderId: { $in: [canonicalUserId, String(userId)] },
        category: 'friend_request',
      }).catch(() => {});

      const notification = await createNotification({
        userId: canonicalFriendId,
        recipientEmail: friend.email || '',
        recipientName: friend.name || '',
        senderId: canonicalUserId,
        senderName: user.name || 'Student',
        senderPhotoUrl: user.photoUrl || (user as any).avatar || '',
        senderEmail: user.email || '',
        title: `👋 Friend Request from ${user.name || 'Student'}`,
        message: `${user.name || 'A fellow student'} sent you a friend request. Accept to connect and start 1v1 private chat!`,
        category: 'friend_request',
        priority: 'high',
        actionUrl: '/?step=arena&tab=friends',
      });

      const io = (global as any).io;
      if (io && notification) {
        try {
          io.to(`unicast-${canonicalFriendId}`).emit('notification', notification);
        } catch (_) {}
      }

      return NextResponse.json({ success: true, message: 'Friend request sent', notification });
    }

    if (action === 'accept') {
      if (!user.friendRequests) user.friendRequests = [];
      if (!friend.friendRequests) friend.friendRequests = [];
      if (!user.friends) user.friends = [];
      if (!friend.friends) friend.friends = [];
      if (!user.following) user.following = [];
      if (!friend.following) friend.following = [];
      if (!user.followers) user.followers = [];
      if (!friend.followers) friend.followers = [];

      const removeTargets = new Set([String(friendId), canonicalFriendId]);
      const removeReverseTargets = new Set([String(userId), canonicalUserId]);

      user.friendRequests = user.friendRequests.filter((id: string) => !removeTargets.has(String(id)));
      friend.friendRequests = friend.friendRequests.filter((id: string) => !removeReverseTargets.has(String(id)));

      // Add to friends for both using canonical IDs
      if (!user.friends.map(String).includes(canonicalFriendId)) user.friends.push(canonicalFriendId);
      if (!friend.friends.map(String).includes(canonicalUserId)) friend.friends.push(canonicalUserId);

      // Automatically follow each other
      if (!user.following.map(String).includes(canonicalFriendId)) user.following.push(canonicalFriendId);
      if (!friend.following.map(String).includes(canonicalUserId)) friend.following.push(canonicalUserId);
      if (!user.followers.map(String).includes(canonicalFriendId)) user.followers.push(canonicalFriendId);
      if (!friend.followers.map(String).includes(canonicalUserId)) friend.followers.push(canonicalUserId);

      if (typeof user.save === 'function') await user.save();
      if (typeof friend.save === 'function') await friend.save();

      // Clean up pending friend_request notification(s)
      await Notification.deleteMany({
        userId: { $in: [canonicalUserId, String(userId)] },
        senderId: { $in: [canonicalFriendId, String(friendId)] },
        category: 'friend_request',
      }).catch(() => {});

      // Notify the requester that their request was accepted
      await createNotification({
        userId: canonicalFriendId,
        recipientEmail: friend.email || '',
        recipientName: friend.name || '',
        senderId: canonicalUserId,
        senderName: user.name || 'Student',
        senderPhotoUrl: user.photoUrl || (user as any).avatar || '',
        senderEmail: user.email || '',
        title: `🤝 ${user.name || 'Student'} accepted your friend request`,
        message: `You are now connected with ${user.name || 'Student'}. Open Friends Chat to start messaging 1v1!`,
        category: 'system',
        priority: 'normal',
        actionUrl: '/?step=arena&tab=friends',
      }).catch(() => {});

      return NextResponse.json({ success: true, message: 'Friend request accepted' });
    }

    if (action === 'decline') {
      if (!user.friendRequests) user.friendRequests = [];
      const removeTargets = new Set([String(friendId), canonicalFriendId]);
      user.friendRequests = user.friendRequests.filter((id: string) => !removeTargets.has(String(id)));
      if (typeof user.save === 'function') await user.save();

      await Notification.deleteMany({
        userId: { $in: [canonicalUserId, String(userId)] },
        senderId: { $in: [canonicalFriendId, String(friendId)] },
        category: 'friend_request',
      }).catch(() => {});

      return NextResponse.json({ success: true, message: 'Friend request declined' });
    }

    if (action === 'remove') {
      if (!user.friends) user.friends = [];
      if (!friend.friends) friend.friends = [];
      const removeFriendIds = new Set([String(friendId), canonicalFriendId]);
      const removeUserIds = new Set([String(userId), canonicalUserId]);
      user.friends = user.friends.filter((id: string) => !removeFriendIds.has(String(id)));
      friend.friends = friend.friends.filter((id: string) => !removeUserIds.has(String(id)));
      if (typeof user.save === 'function') await user.save();
      if (typeof friend.save === 'function') await friend.save();
      return NextResponse.json({ success: true, message: 'Friend removed' });
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (err: any) {
    console.error("POST /api/arena/friends error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
