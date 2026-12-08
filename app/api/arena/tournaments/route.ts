import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Tournament from '@/models/Tournament';
import User from '@/models/User';
import Notification from '@/models/Notification';
import {
  generateTournamentQuestions,
  sortParticipantsForStandings,
  settleAndRemoveTournamentRoom,
  cleanupTournamentNotifications,
  isBotOrGuestId,
} from '@/lib/services/tournamentService';

function sanitizeTournamentDoc(doc: any, requesterId?: string | null) {
  const obj = doc?.toObject ? doc.toObject() : { ...doc };
  const isHost = Boolean(requesterId && obj.createdBy === requesterId);
  obj.hasPassword = Boolean(obj.password && String(obj.password).trim());
  if (!isHost) {
    delete obj.password;
  }
  return obj;
}

export async function GET(req: NextRequest) {
  try {
    await dbConnect();
  } catch (err) {
    console.error('DB connection failed:', err);
    return NextResponse.json({ tournaments: [] });
  }

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  const invite = searchParams.get('invite');
  const requesterId = searchParams.get('userId');
  const knownHash = searchParams.get('hash') || '';

  try {
    const now = new Date();

    // Auto-remove any leftover finished, destroyed, or expired tournament rooms
    const staleTournaments = await Tournament.find({
      $or: [
        { status: 'finished' },
        { isDestroyed: true },
        { expiresAt: { $ne: null, $lte: now } },
      ],
    })
      .select('_id inviteCode')
      .lean();

    if (staleTournaments.length > 0) {
      await Promise.all([
        Tournament.deleteMany({ _id: { $in: staleTournaments.map((t: any) => t._id) } }).catch(() => {}),
        ...staleTournaments.map((t: any) => cleanupTournamentNotifications(String(t._id), t.inviteCode)),
      ]);
    }

    if (invite) {
      const tournament = await Tournament.findOne({ inviteCode: invite.trim().toUpperCase() });
      if (!tournament) {
        return NextResponse.json({ error: 'Tournament not found with this invite code' }, { status: 404 });
      }
      return NextResponse.json({ tournament: sanitizeTournamentDoc(tournament, requesterId) });
    }

    if (id) {
      const tournament = await Tournament.findById(id);
      if (!tournament) {
        return NextResponse.json({ error: 'Tournament not found or already completed', roomRemoved: true }, { status: 404 });
      }
      const sanitized = sanitizeTournamentDoc(tournament, requesterId);
      const standings = sortParticipantsForStandings(sanitized.participants || []);
      return NextResponse.json({ tournament: sanitized, standings });
    }

    const tournaments = await Tournament.find({
      status: { $in: ['open', 'active'] },
      isDestroyed: { $ne: true },
    })
      .sort({ createdAt: -1 })
      .lean();

    const sanitized = tournaments.map((t: any) => sanitizeTournamentDoc(t, requesterId));
    const stateHash = sanitized
      .map((t: any) => {
        const scoreSig = (t.participants || [])
          .map((p: any) => `${p.userId}:${p.score || 0}:${p.finished ? 1 : 0}`)
          .join('|');
        return `${t._id}:${t.status}:${t.participants?.length || 0}:${scoreSig}`;
      })
      .join(';');

    if (knownHash && knownHash === stateHash) {
      return NextResponse.json(
        { success: true, unchanged: true, hash: stateHash },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    return NextResponse.json(
      { success: true, tournaments: sanitized, hash: stateHash },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    console.error('GET /api/arena/tournaments error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
  } catch (err) {
    console.error('DB connection failed, continuing with fallback:', err);
  }

  try {
    const body = await req.json();
    const {
      action,
      name,
      mode,
      difficulty,
      maxParticipants,
      prizePool,
      prizeXP,
      startTime,
      scheduledStartTime,
      password,
      userId,
      userName,
      avatar,
      tournamentId,
      inviteCode,
      matchDuration,
      expiryHours,
      expiresAt,
      questionsPerMatch,
      rules,
    } = body;

    if (!action) {
      return NextResponse.json({ error: 'Action is required' }, { status: 400 });
    }

    // ── 1. CREATE TOURNAMENT & BROADCAST TO ALL STUDENTS ─────────────────
    if (action === 'create') {
      const effectiveUserId = userId || body.hostId;
      if (!effectiveUserId) {
        return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
      }

      const VALID_MODES = ['coding', 'puzzle', 'math', 'gk', 'prediction', 'color', 'custom', 'mixed'];
      let normalizedMode = typeof mode === 'string' ? mode.trim().toLowerCase() : 'coding';
      if (normalizedMode === 'topicdoc') normalizedMode = 'custom';
      if (!VALID_MODES.includes(normalizedMode)) normalizedMode = 'mixed';

      try {
        const pool = Number(prizePool || prizeXP || 1000);
        const eventStartTime = scheduledStartTime
          ? new Date(scheduledStartTime)
          : startTime
          ? new Date(startTime)
          : new Date();
        const generatedCode = `TRN-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
        const hasPwd = Boolean(password && String(password).trim());
        const isPrivateFlag = Boolean(body.isPrivate || hasPwd);
        const durationSec = Number(matchDuration) || 300;
        const expHours = Number(expiryHours) || 24;
        const calculatedExpiresAt = expiresAt ? new Date(expiresAt) : new Date(Date.now() + expHours * 3600 * 1000);
        const qCount = Math.max(3, Math.min(25, Number(questionsPerMatch) || 10));

        const firstPrizeCoins = Number(body.firstPrizeCoins) || Math.floor((pool * 0.6) / 5) || 200;
        const firstPrizeBadge = body.firstPrizeBadge || '👑 Tournament Grand Champion';
        const secondPrizeCoins = Number(body.secondPrizeCoins) || Math.floor((pool * 0.3) / 5) || 100;
        const secondPrizeBadge = body.secondPrizeBadge || '🥈 Elite Runner-Up';
        const totalPrizeCoins = firstPrizeCoins + secondPrizeCoins;

        // Debit host coins for prize pool safely
        let hostDebited = false;
        try {
          const hostUser = await User.findById(effectiveUserId);
          if (hostUser) {
            if ((hostUser.coins || 0) >= totalPrizeCoins) {
              hostUser.coins = (hostUser.coins || 0) - totalPrizeCoins;
            } else {
              hostUser.coins = Math.max(0, (hostUser.coins || 0) - Math.floor(totalPrizeCoins / 2));
            }
            await hostUser.save();
            hostDebited = true;
          }
        } catch (hErr) {
          console.warn('Host debit warning:', hErr);
        }

        let cleanTournamentName = (name || '').trim();
        if (!cleanTournamentName || cleanTournamentName.includes('@')) {
          const modeLabel = normalizedMode.charAt(0).toUpperCase() + normalizedMode.slice(1);
          cleanTournamentName = `${modeLabel} Championship`;
        }

        let normalizedDifficulty = (difficulty || 'intermediate').toLowerCase();
        if (normalizedDifficulty === 'hard') normalizedDifficulty = 'advanced';
        if (normalizedDifficulty === 'easy') normalizedDifficulty = 'beginner';
        if (!['beginner', 'intermediate', 'advanced', 'expert', 'master', 'grandmaster'].includes(normalizedDifficulty)) {
          normalizedDifficulty = 'intermediate';
        }

        const sharedQuestions = generateTournamentQuestions(normalizedMode, normalizedDifficulty, qCount);

        const tournament = await Tournament.create({
          name: cleanTournamentName,
          mode: normalizedMode,
          difficulty: normalizedDifficulty,
          maxParticipants: Number(maxParticipants) || 8,
          matchDuration: durationSec,
          expiryHours: expHours,
          expiresAt: calculatedExpiresAt,
          questionsPerMatch: qCount,
          rules: rules || {
            timePerQuestion: 30,
            pointsPerCorrect: 100,
            penaltyPerWrong: 25,
            allowBots: true,
            passingCutoff: 50,
            customRules: '',
          },
          prizeXP: pool,
          prizePool: pool,
          firstPrizeCoins,
          firstPrizeBadge,
          secondPrizeCoins,
          secondPrizeBadge,
          hostDebited,
          startTime: eventStartTime,
          scheduledStartTime: eventStartTime,
          status: 'open',
          createdBy: effectiveUserId,
          hostName: userName || 'Host',
          password: hasPwd ? String(password).trim() : '',
          inviteCode: generatedCode,
          isPrivate: isPrivateFlag,
          questions: sharedQuestions,
          resultsSettled: false,
          participants: [
            {
              userId: effectiveUserId,
              name: userName || 'Host',
              avatar: avatar || '',
              seed: 1,
              score: 0,
              correctAnswers: 0,
              answeredCount: 0,
              accuracy: 0,
              finished: false,
              joinedAt: new Date(),
            },
          ],
        });

        // Broadcast tournament invite notification once per student (non-admin, excluding host)
        let notifiedCount = 0;
        try {
          const recipientUsers = await User.find(
            {
              ...(userId ? { _id: { $ne: userId } } : {}),
              role: { $ne: 'admin' },
              status: { $ne: 'Suspended' },
            },
            '_id email name'
          )
            .limit(500)
            .lean();

          const isPublic = !hasPwd;
          const actionUrl = `/?step=arena&tab=tournament&tournamentId=${tournament._id}&invite=${generatedCode}&roomCode=${generatedCode}&isPublic=${isPublic}&isPrivate=${!isPublic}`;
          const title = isPublic
            ? `🏆 Live Tournament: ${cleanTournamentName}`
            : `🔒 Private Tournament: ${cleanTournamentName}`;
          const message = isPublic
            ? `${userName || 'Host'} hosted "${cleanTournamentName}" (${String(mode).toUpperCase()})! Code: ${generatedCode}. Click Enter Tournament to join & play live! Prizes: 1st ${firstPrizeCoins} Coins + ${pool} XP`
            : `${userName || 'Host'} hosted private tournament "${cleanTournamentName}"! Code: ${generatedCode}. Enter password to join & play! 1st: ${firstPrizeCoins} Coins | 2nd: ${secondPrizeCoins} Coins`;

          if (recipientUsers.length > 0) {
            const notifs = recipientUsers.map((u: any) => ({
              userId: u._id.toString(),
              recipientEmail: u.email || '',
              recipientName: u.name || 'Student',
              senderId: userId,
              senderName: userName || 'Tournament Host',
              senderPhotoUrl: avatar || '',
              title,
              message,
              category: 'battle_challenge',
              priority: 'high',
              actionUrl,
              isRead: false,
              createdAt: new Date(),
            }));
            await Notification.insertMany(notifs);
            notifiedCount = notifs.length;
          } else {
            await Notification.create({
              userId: 'all',
              recipientEmail: '',
              recipientName: 'All Students',
              senderId: userId,
              senderName: userName || 'Tournament Host',
              senderPhotoUrl: avatar || '',
              title,
              message,
              category: 'battle_challenge',
              priority: 'high',
              actionUrl,
              isRead: false,
              createdAt: new Date(),
            });
            notifiedCount = 1;
          }
        } catch (notifErr) {
          console.error('Failed to broadcast tournament notification:', notifErr);
        }

        return NextResponse.json({
          success: true,
          tournament: sanitizeTournamentDoc(tournament, userId),
          notifiedCount,
        });
      } catch (createErr: any) {
        console.error('Tournament creation error:', createErr);
        return NextResponse.json({ error: 'Failed to create tournament: ' + createErr.message }, { status: 500 });
      }
    }

    // ── 2. JOIN TOURNAMENT (PUBLIC OR PASSWORD-PROTECTED) ────────────────
    if (action === 'join') {
      if ((!tournamentId && !inviteCode) || !userId) {
        return NextResponse.json({ error: 'Tournament identifier and User ID are required' }, { status: 400 });
      }
      if (isBotOrGuestId(userId)) {
        return NextResponse.json({ error: 'Please sign in with a student account to join.' }, { status: 401 });
      }

      try {
        const tournament = tournamentId
          ? await Tournament.findById(tournamentId)
          : await Tournament.findOne({ inviteCode: String(inviteCode).trim().toUpperCase() });

        if (!tournament) {
          return NextResponse.json({ error: 'Tournament not found or already completed' }, { status: 404 });
        }

        if (tournament.status === 'finished' || tournament.isDestroyed) {
          return NextResponse.json({ error: 'This tournament has already finished' }, { status: 400 });
        }

        const isPrivateTournament = Boolean(tournament.isPrivate && tournament.password && tournament.password.trim());
        if (isPrivateTournament && tournament.createdBy !== userId) {
          const suppliedPassword = (body.password || '').trim();
          if (suppliedPassword !== tournament.password.trim()) {
            return NextResponse.json({ error: 'Incorrect tournament password' }, { status: 403 });
          }
        }

        const isAlreadyIn = tournament.participants.some((p: any) => p.userId === userId);
        if (isAlreadyIn) {
          return NextResponse.json({
            success: true,
            message: 'Already joined this tournament',
            tournament: sanitizeTournamentDoc(tournament, userId),
          });
        }

        if (tournament.status !== 'open' && tournament.participants.length >= (tournament.maxParticipants || 8)) {
          return NextResponse.json({ error: 'Tournament room is full or already closed' }, { status: 400 });
        }

        if (tournament.participants.length >= (tournament.maxParticipants || 8)) {
          return NextResponse.json({ error: 'Tournament is already full' }, { status: 400 });
        }

        tournament.participants.push({
          userId,
          name: userName || 'Student',
          avatar: avatar || '',
          seed: tournament.participants.length + 1,
          score: 0,
          correctAnswers: 0,
          answeredCount: 0,
          accuracy: 0,
          finished: false,
          joinedAt: new Date(),
        });

        // Ensure synchronized shared questions exist
        if (!Array.isArray(tournament.questions) || tournament.questions.length === 0) {
          tournament.questions = generateTournamentQuestions(
            tournament.mode,
            tournament.difficulty,
            tournament.questionsPerMatch || 10
          ) as any;
        }

        // Auto-activate simultaneous play as soon as room fills to maxParticipants
        if (tournament.participants.length >= (tournament.maxParticipants || 8)) {
          tournament.status = 'active';
          if (!tournament.startTime) tournament.startTime = new Date();
        }

        await tournament.save();
        return NextResponse.json({
          success: true,
          tournament: sanitizeTournamentDoc(tournament, userId),
        });
      } catch (joinErr: any) {
        console.error('Tournament join error:', joinErr);
        return NextResponse.json({ error: 'Failed to join tournament: ' + joinErr.message }, { status: 500 });
      }
    }

    // ── 3. START SIMULTANEOUS TOURNAMENT (OR OPTIONAL HOST BOT FILL) ────
    if (action === 'start_tournament' || action === 'fill_bots') {
      const tournament = await Tournament.findById(tournamentId);
      if (!tournament) return NextResponse.json({ error: 'Tournament not found' }, { status: 404 });

      if (tournament.createdBy !== userId) {
        return NextResponse.json({ error: 'Only the hosting user can start this tournament' }, { status: 403 });
      }

      if (action === 'fill_bots') {
        const BOT_POOL = [
          'Pradip [AI Bot]',
          'Nova [AI Bot]',
          'CyberFalcon [AI Bot]',
          'QuantumMind [AI Bot]',
          'Viper [AI Bot]',
          'AlphaCode [AI Bot]',
          'ChromaKnight [AI Bot]',
          'LogicMaster [AI Bot]',
        ];
        const targetCount = Math.min(8, tournament.maxParticipants || 4);
        const currentCount = tournament.participants.length;
        const needed = Math.max(0, targetCount - currentCount);

        for (let i = 0; i < needed; i++) {
          const botName = BOT_POOL[(currentCount + i) % BOT_POOL.length];
          tournament.participants.push({
            userId: `bot-${Date.now()}-${i}-${Math.random().toString(36).substring(2, 6)}`,
            name: botName,
            avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(botName)}&background=6366f1&color=fff`,
            seed: currentCount + i + 1,
            score: 0,
            correctAnswers: 0,
            answeredCount: 0,
            accuracy: 0,
            finished: false,
            joinedAt: new Date(),
            eliminated: false,
          });
        }
      } else if (tournament.participants.length < 2 && tournament.rules?.allowBots) {
        // Only add 1 fallback AI rival if host explicitly starts completely alone
        tournament.participants.push({
          userId: `bot-${Date.now()}-solo`,
          name: 'Apex Rival [AI Bot]',
          avatar: 'https://ui-avatars.com/api/?name=Apex+Rival&background=6366f1&color=fff',
          seed: tournament.participants.length + 1,
          score: 0,
          correctAnswers: 0,
          answeredCount: 0,
          accuracy: 0,
          finished: false,
          joinedAt: new Date(),
          eliminated: false,
        });
      }

      if (!Array.isArray(tournament.questions) || tournament.questions.length === 0) {
        tournament.questions = generateTournamentQuestions(
          tournament.mode,
          tournament.difficulty,
          tournament.questionsPerMatch || 10
        ) as any;
      }

      tournament.status = 'active';
      tournament.startTime = new Date();
      tournament.currentRound = 1;
      await tournament.save();

      return NextResponse.json({
        success: true,
        tournament: sanitizeTournamentDoc(tournament, userId),
      });
    }

    // ── 4. ATOMIC PER-USER SCORE SYNC (SIMULTANEOUS MULTI-USER PLAY) ────
    if (action === 'sync_score') {
      if (!tournamentId || !userId) {
        return NextResponse.json({ error: 'tournamentId and userId are required' }, { status: 400 });
      }

      const safeScore = Math.max(0, Number(body.score) || 0);
      const safeCorrect = Math.max(0, Number(body.correctAnswers) || 0);
      const safeAnswered = Math.max(0, Number(body.answeredCount) || 0);
      const safeAccuracy = Math.max(0, Math.min(100, Number(body.accuracy) || 0));

      const updated = await Tournament.findOneAndUpdate(
        { _id: tournamentId, 'participants.userId': userId },
        {
          $set: {
            'participants.$.score': safeScore,
            'participants.$.correctAnswers': safeCorrect,
            'participants.$.answeredCount': safeAnswered,
            'participants.$.accuracy': safeAccuracy,
          },
        },
        { new: true }
      ).lean();

      if (!updated) {
        return NextResponse.json(
          { success: true, roomRemoved: true, message: 'Tournament completed and closed' },
          { status: 200 }
        );
      }

      const standings = sortParticipantsForStandings((updated as any).participants || []);
      return NextResponse.json({
        success: true,
        standings,
        tournament: sanitizeTournamentDoc(updated, userId),
      });
    }

    // ── 5. FINISH PLAYER & AUTO-SETTLE + REMOVE ROOM WHEN COMPLETE ───────
    if (action === 'finish_player' || action === 'complete_room') {
      if (!tournamentId || !userId) {
        return NextResponse.json({ error: 'tournamentId and userId are required' }, { status: 400 });
      }

      const safeScore = Math.max(0, Number(body.score) || 0);
      const safeCorrect = Math.max(0, Number(body.correctAnswers) || 0);
      const safeAnswered = Math.max(0, Number(body.answeredCount) || 0);
      const safeAccuracy = Math.max(0, Math.min(100, Number(body.accuracy) || 0));
      const forceComplete = Boolean(body.forceComplete);

      const updated = await Tournament.findOneAndUpdate(
        { _id: tournamentId, 'participants.userId': userId },
        {
          $set: {
            'participants.$.score': safeScore,
            'participants.$.correctAnswers': safeCorrect,
            'participants.$.answeredCount': safeAnswered,
            'participants.$.accuracy': safeAccuracy,
            'participants.$.finished': true,
            'participants.$.finishedAt': new Date(),
          },
        },
        { new: true }
      );

      if (!updated) {
        return NextResponse.json({
          success: true,
          roomRemoved: true,
          alreadyRemoved: true,
          message: 'Tournament room has completed and closed.',
        });
      }

      // Finalize any AI bot slots fairly before checking overall completion
      const hasBots = (updated.participants || []).some((p: any) => isBotOrGuestId(p.userId));
      if (hasBots) {
        let modifiedBots = false;
        const totalQs = Number(updated.questionsPerMatch) || 10;
        const ptsPerQ = Number(updated.rules?.pointsPerCorrect) || 100;
        for (const p of updated.participants as any[]) {
          if (isBotOrGuestId(p.userId) && !p.finished) {
            const correct = Math.max(1, Math.min(totalQs, Math.floor(totalQs * (0.45 + Math.random() * 0.4))));
            p.score = Math.max(p.score || 0, correct * ptsPerQ);
            p.correctAnswers = correct;
            p.answeredCount = totalQs;
            p.accuracy = Math.round((correct / totalQs) * 100);
            p.finished = true;
            p.finishedAt = new Date();
            modifiedBots = true;
          }
        }
        if (modifiedBots) {
          await updated.save();
        }
      }

      const realParticipants = (updated.participants || []).filter((p: any) => !isBotOrGuestId(p.userId));
      const allRealFinished = realParticipants.length === 0 || realParticipants.every((p: any) => Boolean(p.finished));

      if (allRealFinished || forceComplete) {
        const settled = await settleAndRemoveTournamentRoom(tournamentId);
        return NextResponse.json({
          success: true,
          roomRemoved: settled.roomRemoved,
          completed: true,
          tournament: settled.tournament,
          rankings: settled.rankings,
          winner: settled.rankings[0] || null,
        });
      }

      const standings = sortParticipantsForStandings(updated.participants || []);
      return NextResponse.json({
        success: true,
        roomRemoved: false,
        completed: false,
        waitingForOthers: true,
        standings,
        tournament: sanitizeTournamentDoc(updated, userId),
      });
    }

    // ── 6. HOST CANCEL / DELETE TOURNAMENT ROOM ──────────────────────────
    if (action === 'cancel_tournament' || action === 'delete_tournament') {
      const tournament = await Tournament.findById(tournamentId);
      if (!tournament) return NextResponse.json({ error: 'Tournament not found' }, { status: 404 });

      if (tournament.createdBy !== userId) {
        return NextResponse.json({ error: 'Only the hosting user can cancel this tournament' }, { status: 403 });
      }

      const inv = tournament.inviteCode;
      await Promise.all([
        Tournament.findByIdAndDelete(tournamentId),
        cleanupTournamentNotifications(String(tournamentId), inv),
      ]);

      return NextResponse.json({
        success: true,
        roomRemoved: true,
        message: 'Tournament cancelled and removed successfully',
      });
    }

    return NextResponse.json(
      { error: 'Invalid action. Must be create, join, start_tournament, fill_bots, sync_score, finish_player, or cancel_tournament' },
      { status: 400 }
    );
  } catch (err: any) {
    console.error('POST /api/arena/tournaments error:', err);
    return NextResponse.json({ error: 'Invalid request: ' + err.message }, { status: 400 });
  }
}

// Legacy PUT handler for backward compatibility with bracket view
export async function PUT(req: NextRequest) {
  try {
    await dbConnect();
  } catch (err) {
    console.error('DB connection failed:', err);
    return NextResponse.json({ error: 'Database connection failed' }, { status: 500 });
  }

  try {
    const body = await req.json();
    const { tournamentId, round, match, winnerId, player1Score, player2Score, action } = body;

    if (!tournamentId || round === undefined || match === undefined) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 });
    }

    const tournament = await Tournament.findById(tournamentId);
    if (!tournament) {
      return NextResponse.json({ error: 'Tournament not found or already finished' }, { status: 404 });
    }

    const matchObj = tournament.bracket.find((m: any) => m.round === round && m.match === match);
    if (!matchObj) {
      return NextResponse.json({ error: 'Match not found' }, { status: 404 });
    }

    matchObj.player1Score = player1Score || 0;
    matchObj.player2Score = player2Score || 0;
    if (action === 'start' && matchObj.status === 'pending') {
      matchObj.status = 'active';
      matchObj.startTime = new Date();
    }

    if (winnerId) {
      matchObj.winnerId = winnerId;
      matchObj.status = 'done';
      matchObj.endTime = new Date();

      const player1 = tournament.participants.find((p: any) => p.userId === matchObj.player1Id);
      const player2 = tournament.participants.find((p: any) => p.userId === matchObj.player2Id);
      if (player1) {
        player1.score = Math.max(player1.score || 0, player1Score || 0);
        player1.finished = true;
      }
      if (player2) {
        player2.score = Math.max(player2.score || 0, player2Score || 0);
        player2.finished = true;
      }

      const loserId = matchObj.player1Id === winnerId ? matchObj.player2Id : matchObj.player1Id;
      const loser = tournament.participants.find((p: any) => p.userId === loserId);
      if (loser) loser.eliminated = true;

      const roundMatches = tournament.bracket.filter((m: any) => m.round === round);
      const roundFinished = roundMatches.every((m: any) => m.status === 'done');

      if (roundFinished) {
        const nextRound = round + 1;
        const nextRoundMatches = tournament.bracket.filter((m: any) => m.round === nextRound);

        if (nextRoundMatches.length > 0) {
          for (let i = 0; i < nextRoundMatches.length; i++) {
            const m1 = roundMatches[i * 2];
            const m2 = roundMatches[i * 2 + 1];
            if (m1?.winnerId && m2?.winnerId) {
              nextRoundMatches[i].player1Id = m1.winnerId;
              nextRoundMatches[i].player2Id = m2.winnerId;
              nextRoundMatches[i].status = 'pending';
            }
          }
          tournament.currentRound = nextRound;
          await tournament.save();
          return NextResponse.json({ success: true, tournament: sanitizeTournamentDoc(tournament) });
        }

        await tournament.save();
        const settled = await settleAndRemoveTournamentRoom(tournamentId);
        return NextResponse.json({
          success: true,
          roomRemoved: settled.roomRemoved,
          completed: true,
          tournament: settled.tournament,
          rankings: settled.rankings,
        });
      }
    }

    await tournament.save();
    return NextResponse.json({ success: true, tournament: sanitizeTournamentDoc(tournament) });
  } catch (err: any) {
    console.error('PUT /api/arena/tournaments error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
