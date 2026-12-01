import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Tournament from '@/models/Tournament';
import {
  settleAndRemoveTournamentRoom,
  cleanupTournamentNotifications,
} from '@/lib/services/tournamentService';

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
  } catch (err) {
    console.error('DB connection failed:', err);
    return NextResponse.json({ error: 'Database connection failed' }, { status: 500 });
  }

  try {
    const body = await req.json();
    const { tournamentId, rankings } = body;

    if (!tournamentId) {
      return NextResponse.json({ error: 'Tournament ID is required' }, { status: 400 });
    }

    const result = await settleAndRemoveTournamentRoom(tournamentId, rankings);
    if (result.notFound) {
      return NextResponse.json({
        success: true,
        roomRemoved: true,
        alreadyRemoved: true,
        rankings: Array.isArray(rankings) ? rankings : [],
        message: 'Tournament room already completed and removed',
      });
    }

    return NextResponse.json({
      success: true,
      roomRemoved: result.roomRemoved,
      tournament: result.tournament,
      message: 'Tournament completed and room automatically removed',
      winner: result.tournament?.winnerName || result.rankings[0]?.userName || null,
      rankings: result.rankings,
    });
  } catch (err: any) {
    console.error('POST /api/arena/tournaments/finish error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// DELETE - Manually or automatically destroy a tournament room & its notifications
export async function DELETE(req: NextRequest) {
  try {
    await dbConnect();
  } catch (err) {
    console.error('DB connection failed:', err);
    return NextResponse.json({ error: 'Database connection failed' }, { status: 500 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const tournamentId = searchParams.get('id');

    if (!tournamentId) {
      return NextResponse.json({ error: 'Tournament ID is required' }, { status: 400 });
    }

    const deleted = await Tournament.findByIdAndDelete(tournamentId).lean();
    await cleanupTournamentNotifications(tournamentId, (deleted as any)?.inviteCode);

    return NextResponse.json({
      success: true,
      roomRemoved: true,
      message: 'Tournament room removed successfully',
    });
  } catch (err: any) {
    console.error('DELETE /api/arena/tournaments/finish error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
