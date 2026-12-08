import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { queueLabExecution } from '@/lib/services/labService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      userId,
      questionId,
      language,
      code,
      customInput,
      testCases,
      functionName,
      sampleInput,
      sampleOutput,
      inputSpec,
      debugHint,
      isSubmit,
    } = body;

    if (!userId || !questionId || !language || typeof code !== 'string') {
      return NextResponse.json({ success: false, message: 'Missing required fields' }, { status: 400 });
    }

    const { executeCodeLocal } = await import('@/lib/services/executorService');
    const executionResult = await executeCodeLocal(language, code, customInput || '', {
      testCases: Array.isArray(testCases) ? testCases : undefined,
      functionName: typeof functionName === 'string' ? functionName : undefined,
      sampleInput: typeof sampleInput === 'string' ? sampleInput : undefined,
      sampleOutput: typeof sampleOutput === 'string' ? sampleOutput : undefined,
      inputSpec: inputSpec && typeof inputSpec === 'object' ? inputSpec : undefined,
      debugHint: typeof debugHint === 'string' ? debugHint : undefined,
      isSubmit: Boolean(isSubmit),
    });

    try {
      await dbConnect();
      await queueLabExecution({
        userId,
        questionId,
        language,
        code,
        customInput,
        status: executionResult.passed ? 'Passed' : 'Failed',
      });
    } catch (dbError) {
      console.warn('MongoDB connection failed while storing submission:', dbError);
    }

    const totalCount = executionResult.totalCount ?? 0;
    const passedCount = executionResult.passedCount ?? 0;
    const progress =
      totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : executionResult.passed ? 100 : 0;

    const result = {
      passed: executionResult.passed,
      output: executionResult.output,
      error: executionResult.error,
      runtimeMs: executionResult.runtimeMs,
      memoryMb: Number((2.4 + (executionResult.runtimeMs || 5) * 0.05).toFixed(1)),
      passedCount,
      totalCount,
      progress,
      testResults: executionResult.testResults || [],
      debuggerInfo: executionResult.debuggerInfo || null,
      engine: executionResult.engine || 'coding-lab-engine',
    };

    if (!executionResult.passed) {
      return NextResponse.json(
        { success: false, message: executionResult.error || 'Code verification failed', execution: result },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true, execution: result }, { status: 200 });
  } catch (error: any) {
    return NextResponse.json({ success: false, message: error.message || 'Code execution failed' }, { status: 400 });
  }
}
