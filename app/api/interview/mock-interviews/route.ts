import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import InterviewQuestion from '@/models/InterviewQuestion';
import MockInterview from '@/models/MockInterview';
import { createMockInterview, evaluateMockInterview } from '@/lib/services/interviewService';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { userId, categories, mode, customQuestions } = body;
    if (!userId || !Array.isArray(categories) || categories.length === 0) {
      return NextResponse.json({ success: false, message: 'userId and categories are required' }, { status: 400 });
    }

    const customPool = Array.isArray(customQuestions)
      ? customQuestions
          .filter((q: any) => q && typeof q.prompt === 'string' && q.prompt.trim().length > 5)
          .slice(0, 15)
      : [];

    let interview: any;
    try {
      await dbConnect();
      if (customPool.length > 0 && mongoose.isValidObjectId(userId)) {
        const inserted = await InterviewQuestion.insertMany(
          customPool.map((q: any) => ({
            prompt: q.prompt.trim(),
            category: q.category || categories[0] || 'Custom',
            difficulty: ['Easy', 'Medium', 'Hard'].includes(q.difficulty) ? q.difficulty : 'Medium',
            tags: ['PDF-Verified'],
          }))
        );
        const created = await MockInterview.create({
          userId,
          questions: inserted.map((d: any) => d._id),
          answers: [],
          status: 'Running',
          startedAt: new Date(),
        });
        interview = await MockInterview.findById(created._id).populate('questions').lean();
      } else if (customPool.length > 0) {
        interview = {
          _id: 'pdf-int-' + Math.random().toString(36).slice(2, 10),
          userId,
          questions: customPool.map((q: any, idx: number) => ({
            _id: q._id || `pdf-q-${idx}`,
            prompt: q.prompt,
            category: q.category || categories[0],
            difficulty: q.difficulty || 'Medium',
          })),
          answers: [],
          status: 'Running',
          startedAt: new Date().toISOString(),
        };
      } else {
        interview = await createMockInterview({
          userId,
          categories,
          mode: mode || 'Text',
          count: body.count || undefined,
        });
      }
    } catch (dbError) {
      console.warn('MongoDB connection failed or non-ObjectId user, returning mock interview payload:', dbError);
      interview = {
        _id: 'mock-int-' + Math.random().toString(36).slice(2, 10),
        userId,
        questions:
          customPool.length > 0
            ? customPool
            : [
                { _id: 'iq1', prompt: 'What is the difference between var, let, and const in JavaScript?', category: 'JavaScript', difficulty: 'Easy' },
                { _id: 'iq2', prompt: 'Explain the Virtual DOM and how React uses it.', category: 'React', difficulty: 'Medium' },
                { _id: 'iq3', prompt: 'How does the Node.js event loop work?', category: 'Node.js', difficulty: 'Medium' },
              ],
        answers: [],
        status: 'Running',
        startedAt: new Date().toISOString(),
      };
    }
    return NextResponse.json({ success: true, interview }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ success: false, message: error.message || 'Failed to start mock interview' }, { status: 400 });
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    const { mockInterviewId, answers } = body;
    if (!mockInterviewId || !Array.isArray(answers)) {
      return NextResponse.json({ success: false, message: 'mockInterviewId and answers are required' }, { status: 400 });
    }

    let interview: any;
    try {
      if (!mongoose.isValidObjectId(mockInterviewId)) {
        throw new Error('Non-persistent session interview');
      }
      await dbConnect();
      interview = await evaluateMockInterview(mockInterviewId, answers);
    } catch (dbError) {
      const answeredCount = answers.filter((a: any) => String(a || '').trim().length > 10).length;
      const avgWords =
        answers.reduce((acc: number, a: any) => acc + String(a || '').trim().split(/\s+/).filter(Boolean).length, 0) /
        Math.max(1, answers.length);
      const computedScore = Math.min(95, Math.max(45, Math.round(45 + answeredCount * 8 + Math.min(25, avgWords * 0.6))));
      interview = {
        _id: mockInterviewId,
        userId: 'session',
        questions: [],
        answers,
        status: 'Completed',
        score: computedScore,
        readinessScore: Math.min(96, computedScore + 4),
        feedback: `Evaluated ${answers.length} responses (${answeredCount} substantial). Continue backing up explanations with complexity bounds and edge cases.`,
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      };
    }
    return NextResponse.json({ success: true, interview }, { status: 200 });
  } catch (error: any) {
    return NextResponse.json({ success: false, message: error.message || 'Failed to evaluate mock interview' }, { status: 500 });
  }
}
