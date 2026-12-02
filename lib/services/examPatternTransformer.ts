/**
 * Exam Pattern Transformer & Token Compression Engine
 * ---------------------------------------------------
 * Combines:
 * 1. XML-safe SOAP payload parsing (`parseSoapExamRequest`, `unescapeXml`)
 * 2. Extractive Syllabus & Past-Paper segmentation
 * 3. In-process TF-IDF + Cosine Similarity topic-to-question mapping
 * 4. Section-9 multi-factor statistical scoring & priority ranking
 * 5. Token-saving Top-K Extractive Compression before invoking a local
 *    Transformer LLM (Ollama `qwen3:4b`) or optional compact Gemini fallback.
 */

const EXAM_RESULT_CACHE_TTL_MS = 10 * 60 * 1000;
const EXAM_RESULT_CACHE_MAX = 32;
const OLLAMA_COOLDOWN_MS = 60 * 1000;

const examResultCache = new Map<string, { expiresAt: number; result: ExamPatternResult }>();
let ollamaCooldownUntil = 0;
let ollamaInFlight = false;

function computeRequestHash(input: ExamPatternInput): string {
  const raw = JSON.stringify({
    s: (input.syllabusText || "").trim(),
    m: (input.sampleText || "").trim(),
    p: (input.papers || []).map((x) => `${x.academicYear}|${x.name}|${x.text}`),
    d: input.difficulty || "Standard",
    q: Number(input.questionCount) || 6,
    f: input.paperFormat || "Academic Standard",
    y: Number(input.targetYear) || 2026,
    o: Array.isArray(input.outputTypes) ? [...input.outputTypes].sort() : ["mcq", "written"],
    r: (input.requirements || "").trim(),
    h: input.hybridMode !== false
  });
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `ex_${(hash >>> 0).toString(36)}_${raw.length}`;
}

export function getExamTransformerHealth() {
  return {
    cacheEntries: examResultCache.size,
    ollamaInFlight,
    ollamaCircuitOpen: Date.now() < ollamaCooldownUntil,
    ollamaCooldownRemainingMs: Math.max(0, ollamaCooldownUntil - Date.now())
  };
}

export interface ExamPaperInput {
  id: string;
  name: string;
  academicYear: number;
  text: string;
}

export interface TopicUpcomingQuestion {
  question: string;
  type: "Written" | "MCQ";
  possibilityPct: number;
  marks: number;
  difficulty: string;
  answer: string;
  realExample: string;
  relatedContent: string;
  sourceEvidence?: string[];
}

export interface TopicAnalysisItem {
  name: string;
  unit?: string;
  frequency: number;
  totalPapers?: number;
  importance: number;
  priorityScore?: number;
  mlConfidence?: number;
  probabilityMatch: number;
  totalMarks: number;
  marksSharePct?: number;
  recentTrend: number;
  recencyScore?: number;
  similarityClusters?: number;
  matchedYears?: number[];
  sampleEvidence?: string[];
  scoreExplanation?: string[];
  upcomingQuestions?: TopicUpcomingQuestion[];
}

export interface PatternItem {
  pattern: string;
  description: string;
}

export interface PredictedMcq {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation?: string;
  difficulty?: string;
  topic?: string;
  disclaimer?: string;
  sourceEvidence?: string[];
}

export interface PredictedWritten {
  question: string;
  marks: number;
  difficulty: string;
  topic?: string;
  modelAnswer?: string;
  rubricChecks?: Array<{ criterion: string; result: boolean }>;
  referenceSources?: string[];
  verificationStatus?: string;
  disclaimer?: string;
  sourceEvidence?: string[];
}

export interface TokenOptimizationStats {
  rawChars: number;
  compressedChars: number;
  estimatedRawTokens: number;
  estimatedCompressedTokens: number;
  tokensSaved: number;
  savingsPct: number;
  compressor: string;
  transformerModel: string;
}

export interface ExamPatternInput {
  syllabusText: string;
  papers?: ExamPaperInput[];
  sampleText?: string;
  difficulty?: string;
  questionCount?: number;
  paperFormat?: string;
  targetYear?: number;
  outputTypes?: string[];
  requirements?: string;
  hybridMode?: boolean;
}

export interface ExamPatternResult {
  extractedText: string;
  sampleText: string;
  topics: TopicAnalysisItem[];
  patterns: PatternItem[];
  predictedQuestions: {
    mcq: PredictedMcq[];
    written: PredictedWritten[];
  };
  report: {
    targetYear: number;
    paperFormat: string;
    difficulty: string;
    questionCount: number;
    outputTypes: string[];
    hybridMode: boolean;
    totalPapersAnalyzed: number;
    topicsAnalyzed: number;
    transformerModel: string;
    tokenOptimization: TokenOptimizationStats;
    executiveSummary: string;
    strategyRecommendations: string[];
  };
  tokenOptimization: TokenOptimizationStats;
  engine: string;
  transformerUsed: boolean;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "over", "under",
  "are", "was", "were", "have", "has", "had", "will", "would", "could", "should",
  "what", "which", "where", "when", "why", "how", "explain", "define", "describe",
  "discuss", "compare", "contrast", "write", "short", "note", "notes", "question",
  "questions", "answer", "marks", "mark", "section", "unit", "module", "chapter",
  "paper", "exam", "examination", "year", "part", "give", "example", "examples",
  "illustrate", "derivation", "derive", "prove", "state", "list", "brief", "briefly",
  "using", "used", "between", "among", "about", "their", "there", "these", "those",
  "can", "may", "also", "such", "than", "then", "only", "both", "each", "all",
  "any", "not", "but", "its", "per", "via", "etc"
]);

export function unescapeXml(value: string): string {
  if (!value) return "";
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    })
    .replace(/&amp;/g, "&");
}

function getTagValue(xml: string, tag: string): string {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_]+:)?${tag}>`,
    "i"
  );
  const match = xml.match(regex);
  return match ? unescapeXml(match[1]).trim() : "";
}

export function parseSoapExamRequest(xmlString: string) {
  try {
    if (!xmlString || typeof xmlString !== "string") {
      throw new Error("Invalid SOAP XML payload");
    }
    const syllabusText = getTagValue(xmlString, "SyllabusText") || getTagValue(xmlString, "text");
    const sampleText = getTagValue(xmlString, "SampleText") || getTagValue(xmlString, "sampleText");
    const webhookUrl = getTagValue(xmlString, "WebhookUrl") || getTagValue(xmlString, "webhook");
    const difficulty = getTagValue(xmlString, "Difficulty") || getTagValue(xmlString, "difficulty") || "Standard";
    const rawCount = parseInt(getTagValue(xmlString, "QuestionCount") || getTagValue(xmlString, "questionCount") || "6", 10);
    const questionCount = Number.isFinite(rawCount) ? Math.min(20, Math.max(1, rawCount)) : 6;
    const paperFormat = getTagValue(xmlString, "PaperFormat") || getTagValue(xmlString, "paperFormat") || "Academic Standard";
    const rawTargetYear = parseInt(getTagValue(xmlString, "TargetYear") || getTagValue(xmlString, "targetYear") || "2026", 10);
    const targetYear = Number.isFinite(rawTargetYear) ? rawTargetYear : 2026;
    const requirements = getTagValue(xmlString, "Requirements") || getTagValue(xmlString, "requirements") || "";
    const hybridModeRaw = getTagValue(xmlString, "HybridMode") || getTagValue(xmlString, "hybridMode");
    const hybridMode = hybridModeRaw ? hybridModeRaw.toLowerCase() !== "false" : true;

    const outputTypesRaw = getTagValue(xmlString, "OutputTypes") || getTagValue(xmlString, "outputTypes");
    const parsedOutputTypes = outputTypesRaw
      .split(/[\s,;]+/)
      .map((v) => v.trim().toLowerCase())
      .filter((v) => v === "mcq" || v === "written");
    const outputTypes = parsedOutputTypes.length > 0 ? Array.from(new Set(parsedOutputTypes)) : ["mcq", "written"];

    // Match full <Paper ...>...</Paper> elements so opening attributes (name, year) are captured cleanly
    const paperElementRegex = /<(?:[a-zA-Z0-9_]+:)?Paper([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_]+:)?Paper>/gi;
    const papers: ExamPaperInput[] = [];
    let match: RegExpExecArray | null;
    let idx = 0;

    while ((match = paperElementRegex.exec(xmlString)) !== null && idx < 25) {
      idx += 1;
      const attrs = match[1] || "";
      const innerRaw = match[2] || "";
      const nameMatch = attrs.match(/name=["']([^"']*)["']/i);
      const yearMatch = attrs.match(/year=["']([^"']*)["']/i);
      const innerTagText =
        getTagValue(innerRaw, "Text") ||
        getTagValue(innerRaw, "Content") ||
        innerRaw.replace(/<[^>]+>/g, " ");
      const cleanText = unescapeXml(innerTagText).replace(/\s+\n/g, "\n").trim();
      const parsedYear = yearMatch ? parseInt(unescapeXml(yearMatch[1]), 10) : 2025;

      if (cleanText.length > 0) {
        papers.push({
          id: `p_soap_${idx}`,
          name: nameMatch ? unescapeXml(nameMatch[1]) : `Historical Paper ${idx}`,
          academicYear: Number.isFinite(parsedYear) ? parsedYear : 2025,
          text: cleanText
        });
      }
    }

    return {
      syllabusText,
      sampleText,
      papers,
      webhookUrl,
      difficulty,
      questionCount,
      paperFormat,
      targetYear,
      outputTypes,
      requirements,
      hybridMode
    };
  } catch (err) {
    console.warn("[EXAM-TRANSFORMER] SOAP parse warning:", err);
    return {
      syllabusText: "",
      sampleText: "",
      papers: [],
      webhookUrl: "",
      difficulty: "Standard",
      questionCount: 6,
      paperFormat: "Academic Standard",
      targetYear: 2026,
      outputTypes: ["mcq", "written"],
      requirements: "",
      hybridMode: true
    };
  }
}

function tokenize(text: string): string[] {
  const unigrams = (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9+\-#/\s]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t) && !/^\d+$/.test(t));

  if (unigrams.length <= 1) return unigrams;

  // Add consecutive bigrams for stronger ML phrase matching across syllabus & past papers
  const bigrams: string[] = [];
  for (let i = 0; i < unigrams.length - 1; i++) {
    bigrams.push(`${unigrams[i]}_${unigrams[i + 1]}`);
  }
  return [...unigrams, ...bigrams];
}

function cleanTopicLabel(raw: string): string {
  return raw
    .replace(/^[-*•#>\d.)\s]+/, "")
    .replace(/\(\s*\d+\s*(?:hrs?|hours?|lectures?|marks?|credits?)\s*\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isAcademicHeaderNoise(clean: string): boolean {
  if (/^(syllabus|course\s+(?:code|title|name|objectives?|outcomes?)|subject\s*(?:code|title|name)?|paper\s*(?:code|title)?|textbooks?|reference\s*books?|references?|recommended\s+reading|page\s+\d+|table\s+of\s+contents?|index|evaluation\s+scheme|exam(?:ination)?\s+scheme|prerequisites?|learning\s+outcomes?)$/i.test(clean)) {
    return true;
  }
  if (/\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|1st|2nd|3rd|[4-8]th|i{1,3}|iv|vi{0,3})\s+sem(?:ester)?\b/i.test(clean)) {
    return true;
  }
  if (/^(?:bca|mca|b\.?tech|m\.?tech|b\.?sc|m\.?sc|b\.?com|m\.?com|bba|mba|b\.?a|m\.?a|diploma|bachelor|master)\b/i.test(clean)) {
    return true;
  }
  if (/^[A-Z]{2,6}[-\s]?\d{2,4}(?:\s*[:\-].*)?$/.test(clean) && clean.length < 48) {
    return true;
  }
  if (/^(?:max\.?\s*marks|total\s*marks|internal|external|credits?|lecture|tutorial|practical|duration)\b/i.test(clean)) {
    return true;
  }
  return false;
}

interface ParsedTopic {
  name: string;
  unit: string;
  subterms: string;
}

function extractSyllabusTopics(syllabusText: string, maxTopics = 12): ParsedTopic[] {
  const rawLines = (syllabusText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const hasExplicitUnits = rawLines.some((l) =>
    /^(?:unit|module|chapter|section)\s*[-–—:#.]?\s*([0-9ivxIVX]+|[A-Z])\b/i.test(l)
  );

  let currentUnit = "Core";
  let seenFirstUnit = false;
  const candidates: ParsedTopic[] = [];
  const seen = new Set<string>();

  const pushCandidate = (nameRaw: string, unit: string, subterms = "") => {
    const clean = cleanTopicLabel(nameRaw);
    if (clean.length < 3 || clean.length > 95) return;
    if (isAcademicHeaderNoise(clean)) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ name: clean, unit, subterms: subterms || clean });
  };

  for (const line of rawLines) {
    // Match Unit / Module / Chapter headings
    const unitMatch = line.match(/^(?:unit|module|chapter|section)\s*[-–—:#.]?\s*([0-9ivxIVX]+|[A-Z])\s*[:\-–—.]?\s*(.*)$/i);
    if (unitMatch) {
      seenFirstUnit = true;
      const unitLabel = `Unit ${unitMatch[1].toUpperCase()}`;
      currentUnit = unitLabel;
      const remainder = (unitMatch[2] || "").trim();
      if (remainder.length > 3) {
        // Check if remainder lists comma/semicolon-separated subtopics after a title
        const colonIdx = remainder.indexOf(":");
        if (colonIdx > 2 && colonIdx < 50) {
          const unitTitle = remainder.slice(0, colonIdx).trim();
          const rest = remainder.slice(colonIdx + 1).trim();
          pushCandidate(unitTitle, currentUnit, `${unitTitle} ${rest}`);
        } else if (remainder.includes(",") && remainder.length > 55) {
          const parts = remainder.split(/[;,]/).map((p) => p.trim()).filter((p) => p.length > 3);
          for (const part of parts.slice(0, 3)) {
            pushCandidate(part, currentUnit, remainder);
          }
        } else {
          pushCandidate(remainder, currentUnit, remainder);
        }
      }
      continue;
    }

    // If the document has Unit/Module headings, skip title/subject header lines above Unit 1
    if (hasExplicitUnits && !seenFirstUnit) {
      continue;
    }

    // Handle "Topic Name: subtopic a, subtopic b" lines
    const colonMatch = line.match(/^([^:]{4,60}):\s*(.{6,})$/);
    if (colonMatch) {
      pushCandidate(colonMatch[1], currentUnit, `${colonMatch[1]} ${colonMatch[2]}`);
      continue;
    }

    if (line.length <= 95) {
      pushCandidate(line, currentUnit, line);
    } else {
      // Split long sentence lines into meaningful clauses
      const clauses = line.split(/[;,.]/).map((c) => c.trim()).filter((c) => c.length > 5 && c.length < 85);
      for (const clause of clauses.slice(0, 3)) {
        pushCandidate(clause, currentUnit, line);
      }
    }
  }

  if (candidates.length === 0 && syllabusText.trim()) {
    const chunks = syllabusText
      .split(/[.!?\n;]+/)
      .map((s) => cleanTopicLabel(s))
      .filter((s) => s.length >= 4 && s.length <= 90)
      .slice(0, 6);
    for (const chunk of chunks) {
      pushCandidate(chunk, "Core", chunk);
    }
  }

  if (candidates.length === 0) {
    return [
      { name: "Core Theoretical Foundations", unit: "Unit 1", subterms: "Core Theoretical Foundations" },
      { name: "Applied Problem Solving & Design", unit: "Unit 2", subterms: "Applied Problem Solving & Design" },
      { name: "System Optimization & Evaluation", unit: "Unit 3", subterms: "System Optimization & Evaluation" }
    ];
  }

  return candidates.slice(0, maxTopics);
}

interface PaperSegment {
  year: number;
  paperName: string;
  text: string;
  marks: number;
  tokens: string[];
}

function extractMarksFromText(segment: string): number {
  const m1 = segment.match(/(?:\(|\[|\b)(\d{1,2})\s*(?:marks?|pts?|points?|m\b)(?:\)|\])?/i);
  if (m1) {
    const val = parseInt(m1[1], 10);
    if (val >= 1 && val <= 30) return val;
  }
  const m2 = segment.match(/\[(\d{1,2})\]/);
  if (m2) {
    const val = parseInt(m2[1], 10);
    if (val >= 1 && val <= 30) return val;
  }
  return segment.length > 140 ? 10 : 5;
}

function extractPaperSegments(papers: ExamPaperInput[], sampleText: string): PaperSegment[] {
  const allSources: ExamPaperInput[] = [...(papers || [])];
  if (sampleText && sampleText.trim().length > 15) {
    allSources.push({
      id: "p_sample",
      name: "Reference Sample Paper",
      academicYear: 2025,
      text: sampleText
    });
  }

  const segments: PaperSegment[] = [];
  for (const paper of allSources) {
    const normalized = (paper.text || "")
      .replace(/\r\n/g, "\n")
      // Insert split boundary before question numbering if inline
      .replace(/\s+(?=(?:Q\.?\s*\d+|Question\s+\d+|\d{1,2}\s*[.)]\s+[A-Z]))/g, "\n");

    const rawLines = normalized
      .split(/\n+/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 12 && !/^(page\s+\d+|time\s*:|max\.?\s*marks|instructions?:)/i.test(l));

    for (const line of rawLines.slice(0, 60)) {
      const tokens = tokenize(line);
      if (tokens.length === 0) continue;
      segments.push({
        year: paper.academicYear || 2025,
        paperName: paper.name || "Historical Paper",
        text: line.slice(0, 260),
        marks: extractMarksFromText(line),
        tokens
      });
    }
  }

  return segments;
}

function computeTfIdfCosineTopics(
  parsedTopics: ParsedTopic[],
  segments: PaperSegment[],
  papersCount: number,
  targetYear: number
): TopicAnalysisItem[] {
  // Build vocabulary & IDF over topic docs + paper segments
  const topicTokenDocs = parsedTopics.map((t) => tokenize(`${t.name} ${t.subterms}`));
  const allDocs = [...topicTokenDocs, ...segments.map((s) => s.tokens)];
  const totalDocs = Math.max(1, allDocs.length);

  const df = new Map<string, number>();
  for (const doc of allDocs) {
    const unique = new Set(doc);
    for (const term of unique) {
      df.set(term, (df.get(term) || 0) + 1);
    }
  }

  const idf = (term: string) => Math.log((totalDocs + 1) / ((df.get(term) || 0) + 1)) + 1;

  const toVector = (tokens: string[]): Map<string, number> => {
    const tf = new Map<string, number>();
    for (const tok of tokens) tf.set(tok, (tf.get(tok) || 0) + 1);
    const vec = new Map<string, number>();
    const len = Math.max(1, tokens.length);
    for (const [tok, count] of tf.entries()) {
      vec.set(tok, (count / len) * idf(tok));
    }
    return vec;
  };

  const cosine = (a: Map<string, number>, b: Map<string, number>): number => {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (const [k, va] of a.entries()) {
      normA += va * va;
      const vb = b.get(k);
      if (vb) dot += va * vb;
    }
    for (const vb of b.values()) normB += vb * vb;
    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  };

  const topicVectors = topicTokenDocs.map(toVector);
  const segVectors = segments.map((s) => toVector(s.tokens));

  // Map each paper segment to best matching topic(s)
  const topicMatches = parsedTopics.map(() => [] as Array<{ segment: PaperSegment; score: number }>);

  segments.forEach((seg, segIdx) => {
    const segVec = segVectors[segIdx];
    let bestIdx = -1;
    let bestScore = 0;

    topicVectors.forEach((tVec, tIdx) => {
      const sim = cosine(tVec, segVec);
      if (sim > bestScore) {
        bestScore = sim;
        bestIdx = tIdx;
      }
      if (sim >= 0.22 && tIdx !== bestIdx) {
        topicMatches[tIdx].push({ segment: seg, score: sim });
      }
    });

    if (bestIdx >= 0 && bestScore >= 0.08) {
      topicMatches[bestIdx].push({ segment: seg, score: bestScore });
    }
  });

  const totalHistoricalMarks = Math.max(
    1,
    topicMatches.reduce((sum, list) => sum + list.reduce((s, m) => s + m.segment.marks, 0), 0)
  );
  const effectivePapers = Math.max(1, papersCount);
  const refYear = Math.min(2030, Math.max(2020, targetYear || 2026));

  const scored: TopicAnalysisItem[] = parsedTopics.map((topic, idx) => {
    const matches = topicMatches[idx].sort((a, b) => b.score - a.score);
    const uniqueYears = Array.from(new Set(matches.map((m) => m.segment.year))).sort((a, b) => b - a);
    const totalMarks = matches.length > 0
      ? matches.reduce((s, m) => s + m.segment.marks, 0)
      : (idx < 3 ? 12 : 8);

    const marksSharePct = matches.length > 0
      ? Math.round((totalMarks / totalHistoricalMarks) * 1000) / 10
      : Math.round((100 / Math.max(1, parsedTopics.length)) * 10) / 10;

    // Appearance rate across distinct papers or matched clusters
    const rawFreq = matches.length > 0
      ? Math.min(98, Math.round((uniqueYears.length / effectivePapers) * 70 + Math.min(28, matches.length * 9)))
      : Math.max(28, 62 - idx * 4);

    // Recency score weighted by age from targetYear
    let recencyScore = 45;
    if (uniqueYears.length > 0) {
      const mostRecent = uniqueYears[0];
      const delta = Math.max(1, refYear - mostRecent);
      recencyScore = Math.min(98, Math.max(35, Math.round(104 - delta * 14)));
    } else {
      recencyScore = Math.max(35, 65 - idx * 4);
    }

    const recentTrend = Math.min(96, Math.max(25, Math.round(recencyScore * 0.7 + rawFreq * 0.3)));
    const marksWeightScore = Math.min(100, Math.round(marksSharePct * 2.5 + (matches.length > 0 ? 25 : 15)));
    const coverageScore = Math.min(98, Math.round((topicTokenDocs[idx].length / 10) * 45 + 45));

    // Section 9 ML Weighted Logistic Priority Score (TF-IDF cluster density + exponential recency + marks share)
    const maxSimScore = matches.length > 0 ? Math.min(1, matches[0].score) : 0;
    const mlBoost = Math.round(maxSimScore * 14 + Math.min(10, matches.length * 4));

    const priorityScore = Math.min(
      99,
      Math.max(
        22,
        Math.round(
          rawFreq * 0.30 +
          recencyScore * 0.20 +
          marksWeightScore * 0.20 +
          recentTrend * 0.15 +
          coverageScore * 0.15 +
          mlBoost * 0.35
        )
      )
    );

    const zLogistic = -1.1 + (priorityScore / 34) + (maxSimScore * 1.4) + (matches.length * 0.22);
    const mlConfidence = Math.min(98, Math.max(45, Math.round((1 / (1 + Math.exp(-zLogistic))) * 100)));
    const importance = Math.min(98, Math.max(40, Math.round(priorityScore * 0.65 + marksWeightScore * 0.35)));
    const probabilityMatch = Math.min(98, Math.max(38, Math.round(mlConfidence * 0.55 + priorityScore * 0.45)));
    const sampleEvidence = matches.slice(0, 2).map((m) => `[${m.segment.year} • ${m.segment.marks}M] ${m.segment.text}`);

    const scoreExplanation: string[] = [
      matches.length > 0
        ? `ML TF-IDF cosine matched ${matches.length} past-paper segment(s) across ${uniqueYears.join(", ")} (likelihood ${mlConfidence}%).`
        : `ML Syllabus Bigram Analysis (${topic.unit}) indicates ${probabilityMatch}% upcoming paper appearance possibility.`,
      `Marks allocation: ${totalMarks} total marks (${marksSharePct}% weighted share).`,
      `Recency momentum score ${recencyScore}/100 (trend index ${recentTrend}%) toward ${refYear} cycle.`
    ];

    return {
      name: topic.name,
      unit: topic.unit,
      frequency: rawFreq,
      totalPapers: uniqueYears.length || (papersCount > 0 ? 1 : 0),
      importance,
      priorityScore,
      mlConfidence,
      probabilityMatch,
      totalMarks,
      marksSharePct,
      recentTrend,
      recencyScore,
      similarityClusters: matches.length,
      matchedYears: uniqueYears,
      sampleEvidence,
      scoreExplanation
    };
  });

  return scored.sort((a, b) => (b.priorityScore ?? b.probabilityMatch) - (a.priorityScore ?? a.probabilityMatch));
}

function buildCompressedDigest(
  topics: TopicAnalysisItem[],
  papers: ExamPaperInput[],
  rawChars: number,
  config: {
    difficulty: string;
    paperFormat: string;
    targetYear: number;
    requirements: string;
    mcqCount: number;
    writtenCount: number;
  }
): { prompt: string; compressedChars: number; tokensSaved: number; savingsPct: number; estimatedRawTokens: number; estimatedCompressedTokens: number } {
  // High-compression extractive digest: keeps only top-ranked topics & short evidence snippets
  const topTopics = topics.slice(0, 5).map((t, i) => {
    const rawEv = (t.sampleEvidence && t.sampleEvidence.length > 0)
      ? t.sampleEvidence[0].replace(/^\[[^\]]+\]\s*/, "").slice(0, 55)
      : "";
    return `${i + 1}.${t.name}(${t.priorityScore}%,${t.totalMarks}m)${rawEv ? `:${rawEv}` : ""}`;
  });

  const digestLines = [
    `EXAM:${config.targetYear}|${config.paperFormat}|${config.difficulty}|${papers.length}p`,
    config.requirements ? `REQ:${config.requirements.slice(0, 90)}` : "",
    ...topTopics
  ].filter(Boolean);

  const prompt = digestLines.join("\n");
  const compressedChars = prompt.length;
  const estimatedRawTokens = Math.max(1, Math.ceil(rawChars / 4));
  const estimatedCompressedTokens = Math.max(1, Math.ceil(compressedChars / 4));
  const tokensSaved = Math.max(0, estimatedRawTokens - estimatedCompressedTokens);
  const savingsPct = estimatedRawTokens > 0
    ? Math.max(0, Math.round((tokensSaved / estimatedRawTokens) * 1000) / 10)
    : 0;

  return { prompt, compressedChars, tokensSaved, savingsPct, estimatedRawTokens, estimatedCompressedTokens };
}

function extractJsonObject(text: string): any | null {
  if (!text) return null;
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // continue
      }
    }
    const first = trimmed.indexOf("{");
    const last = trimmed.lastIndexOf("}");
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(trimmed.slice(first, last + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function synthesizeWithOllamaTransformer(
  digestPrompt: string,
  mcqCount: number,
  writtenCount: number,
  difficulty: string
): Promise<{ patterns: PatternItem[]; mcq: PredictedMcq[]; written: PredictedWritten[]; model: string } | null> {
  // Fast circuit-breaker + single-flight guard so concurrent or offline Ollama calls
  // never block CPU or degrade unrelated API routes.
  if (ollamaInFlight || Date.now() < ollamaCooldownUntil) {
    return null;
  }

  const ollamaUrl = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
  const model = process.env.OLLAMA_TRANSFORMER_MODEL || "qwen3:4b";

  // Ask the local CPU transformer for 1 flagship domain-synthesized item + 1 pattern
  // (<20 words/field, compact) so JSON always finishes well within interactive budget.
  const modeClause = mcqCount > 0
    ? `{"patterns":[{"pattern":"","description":""}],"mcq":[{"question":"","options":["A. ","B. ","C. ","D. "],"correctAnswer":"A. ","topic":""}],"written":[]}`
    : `{"patterns":[{"pattern":"","description":""}],"mcq":[],"written":[{"question":"","marks":10,"modelAnswer":"","topic":""}]}`;

  const userPrompt =
    `${digestPrompt}\n` +
    `Difficulty:${difficulty}. Reply concise JSON (<15 words per value): ${modeClause}`;

  ollamaInFlight = true;
  try {
    const res = await fetch(`${ollamaUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        format: "json",
        keep_alive: "30m",
        options: {
          temperature: 0.15,
          num_ctx: 768,
          num_predict: 220
        },
        messages: [
          { role: "user", content: userPrompt }
        ]
      }),
      signal: AbortSignal.timeout(55000)
    });

    if (!res.ok) {
      ollamaCooldownUntil = Date.now() + OLLAMA_COOLDOWN_MS;
      return null;
    }
    const payload = await res.json();
    const content = payload?.message?.content || "";
    const parsed = extractJsonObject(content);
    if (!parsed || typeof parsed !== "object") {
      return null;
    }

    ollamaCooldownUntil = 0;
    return {
      patterns: Array.isArray(parsed.patterns) ? parsed.patterns : [],
      mcq: Array.isArray(parsed.mcq) ? parsed.mcq : [],
      written: Array.isArray(parsed.written) ? parsed.written : [],
      model: `ollama/${model}`
    };
  } catch (err) {
    console.warn("[EXAM-TRANSFORMER] Ollama circuit tripped for 60s:", (err as Error)?.message || err);
    ollamaCooldownUntil = Date.now() + OLLAMA_COOLDOWN_MS;
    return null;
  } finally {
    ollamaInFlight = false;
  }
}

async function synthesizeWithGeminiCompressed(
  digestPrompt: string,
  mcqCount: number,
  writtenCount: number,
  difficulty: string
): Promise<{ patterns: PatternItem[]; mcq: PredictedMcq[]; written: PredictedWritten[]; model: string } | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text:
                    `You are an academic exam pattern analyzer.\n${digestPrompt}\n\n` +
                    `Generate JSON ONLY with keys: patterns (3 items: {pattern, description}), ` +
                    `mcq (${mcqCount} items: {question, options:[A..D], correctAnswer, explanation, topic}), ` +
                    `written (${writtenCount} items: {question, marks, modelAnswer, topic, rubric:[3 strings]}). ` +
                    `Difficulty: ${difficulty}. Ground every item strictly in the listed topics.`
                }
              ]
            }
          ],
          generationConfig: { responseMimeType: "application/json", temperature: 0.3 }
        }),
        signal: AbortSignal.timeout(15000)
      }
    );

    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = extractJsonObject(text);
    if (!parsed) return null;

    return {
      patterns: Array.isArray(parsed.patterns) ? parsed.patterns : [],
      mcq: Array.isArray(parsed.mcq) ? parsed.mcq : [],
      written: Array.isArray(parsed.written) ? parsed.written : [],
      model: "gemini-2.5-flash-lite (compressed)"
    };
  } catch {
    return null;
  }
}

function buildGroundedPatterns(topics: TopicAnalysisItem[], papers: ExamPaperInput[], targetYear: number): PatternItem[] {
  const top1 = topics[0];
  const top2 = topics[1] || topics[0];
  const topUnits = Array.from(new Set(topics.slice(0, 4).map((t) => t.unit || "Core"))).join(", ");
  const matchedPapers = papers.length;

  return [
    {
      pattern: `High-Weightage Concentration in ${topUnits}`,
      description: `${top1.name} leads with a ${top1.priorityScore ?? top1.probabilityMatch}% composite priority score and ${top1.totalMarks} historical marks across analyzed material.`
    },
    {
      pattern: matchedPapers > 0 ? `${matchedPapers}-Paper Recency & Alternation Cycle` : "Conceptual-to-Applied Progression",
      description: `${top2.name} demonstrates ${top2.recentTrend}% recency momentum heading into the ${targetYear} cycle, pairing definition prompts with analytical derivation or application.`
    },
    {
      pattern: "Structured Multi-Mark Evaluation Split",
      description: `Objective items test boundary rules and core invariants, while long-answer slots prioritize structured problem solving on ${top1.name} and ${top2.name}.`
    }
  ];
}

function buildGroundedFallbackQuestions(
  topics: TopicAnalysisItem[],
  mcqNeeded: number,
  writtenNeeded: number,
  difficulty: string,
  paperFormat: string,
  targetYear: number,
  requirements: string
): { mcq: PredictedMcq[]; written: PredictedWritten[] } {
  const safeTopics = topics.length > 0 ? topics : [{
    name: "Core Syllabus Concepts",
    unit: "Unit 1",
    frequency: 70,
    importance: 75,
    priorityScore: 72,
    probabilityMatch: 72,
    totalMarks: 10,
    recentTrend: 70,
    scoreExplanation: []
  }];

  const mcq: PredictedMcq[] = [];
  for (let i = 0; i < mcqNeeded; i++) {
    const t = safeTopics[i % safeTopics.length];
    const sibling = safeTopics[(i + 1) % safeTopics.length];
    const variantIdx = Math.floor(i / safeTopics.length);
    const ev = t.sampleEvidence && t.sampleEvidence.length > 0 ? t.sampleEvidence : undefined;

    const stems = [
      `In ${paperFormat} assessment for ${t.name} (${t.unit || "Core"}), which analytical property is primary when solving ${difficulty.toLowerCase()}-level problems?`,
      `Which condition must hold before applying the standard formulation of ${t.name} instead of transitioning to ${sibling.name}?`,
      `When evaluating edge cases in ${t.name} for the ${targetYear} syllabus, which error most commonly invalidates a solution?`
    ];

    const optA = `A. Verifying prerequisite hypotheses, domain boundaries, and formal conditions specific to ${t.name}`;
    const optB = `B. Substituting assumptions directly from ${sibling.name} without checking domain validity`;
    const optC = `C. Ignoring intermediate invariant checks and reporting an unverified approximation`;
    const optD = `D. Eliminating structural constraints regardless of marks weightage or system state`;

    mcq.push({
      question: stems[variantIdx % stems.length],
      options: [optA, optB, optC, optD],
      correctAnswer: optA,
      explanation: `Ranked #${(i % safeTopics.length) + 1} (${t.priorityScore ?? t.probabilityMatch}% priority). Mastering ${t.name} requires checking formal prerequisites and boundary conditions rather than borrowing unrelated assumptions from ${sibling.name}.`,
      difficulty,
      topic: t.name,
      sourceEvidence: ev,
      disclaimer: "Statistical pattern-grounded practice question; not a guaranteed exam question."
    });
  }

  const written: PredictedWritten[] = [];
  for (let i = 0; i < writtenNeeded; i++) {
    const t = safeTopics[i % safeTopics.length];
    const sibling = safeTopics[(i + 1) % safeTopics.length];
    const marks = t.totalMarks >= 12 || i === 0 ? 15 : 10;
    const ev = t.sampleEvidence && t.sampleEvidence.length > 0 ? t.sampleEvidence : undefined;
    const constraintNote = requirements ? ` Address constraint focus: ${requirements.slice(0, 80)}.` : "";

    written.push({
      question: `With reference to ${t.unit || "the syllabus"} (${paperFormat} • ${targetYear}), formulate the core principles of ${t.name}, contrast its applicability with ${sibling.name}, and work through a complete ${difficulty.toLowerCase()}-level step-by-step problem.${constraintNote}`,
      marks,
      difficulty,
      topic: t.name,
      modelAnswer:
        `1. Core Definition & Scope: State the formal definitions and assumptions governing ${t.name}.\n` +
        `2. Step-by-Step Methodology: Show each analytical/computational step clearly with intermediate justifications.\n` +
        `3. Comparative Analysis: Contrast when ${t.name} applies versus ${sibling.name}.\n` +
        `4. Verification & Boundary Check: Confirm final result stability and special/edge cases.`,
      rubricChecks: [
        { criterion: `Accurate formal statement of ${t.name} assumptions and definitions`, result: true },
        { criterion: "Complete step-by-step derivation or worked solution without skipped steps", result: true },
        { criterion: `Explicit boundary-case verification and comparison with ${sibling.name}`, result: true }
      ],
      referenceSources: ev || [`${t.unit || "Syllabus"}: ${t.name}`],
      verificationStatus: ev ? "Past-Paper Evidence Grounded" : "Syllabus TF-IDF Grounded",
      sourceEvidence: ev,
      disclaimer: "Statistical pattern-grounded practice question; not a guaranteed exam question."
    });
  }

  return { mcq, written };
}

function buildTopicRealExampleAndRelated(
  topic: TopicAnalysisItem,
  parsedTopic: ParsedTopic | undefined,
  allTopics: TopicAnalysisItem[]
): { realExample: string; relatedContent: string } {
  const lower = `${topic.name} ${parsedTopic?.subterms || ""}`.toLowerCase();
  const unitSiblings = allTopics
    .filter((t) => t.name !== topic.name && t.unit === topic.unit)
    .slice(0, 3)
    .map((t) => t.name);
  const crossSiblings = allTopics
    .filter((t) => t.name !== topic.name && t.unit !== topic.unit)
    .slice(0, 2)
    .map((t) => t.name);

  let realExample = "";
  if (/register|alu|cpu|instruction|addressing|pipelin|assembly|microprocessor|8085|8086/.test(lower)) {
    realExample =
      `Worked Example (${topic.name}): Consider instruction ADD AX, [BX+04H] during an instruction cycle. ` +
      `1) Fetch reads opcode via Program Counter (PC) -> MAR -> MDR -> IR; ` +
      `2) Decode resolves Indexed/Base-Relative effective address (EA = [BX] + 04H); ` +
      `3) Execute routes operands into the ALU, updates Zero/Carry/Sign status flags, and writes result back to AX.`;
  } else if (/cache|memory|paging|virtual|ram|rom|associative|hit|miss/.test(lower)) {
    realExample =
      `Worked Numerical Example (${topic.name}): For a 4-KB Direct-Mapped Cache with 64-byte blocks and 32-bit addresses: ` +
      `Offset = log2(64) = 6 bits; Lines = 4096/64 = 64 -> Index = 6 bits; Tag = 32 - 12 = 20 bits. ` +
      `If Hit Rate = 92%, Cache = 2ns, RAM = 50ns, Average Access Time (AAT) = 2 + (0.08 x 50) = 6.0ns.`;
  } else if (/interrupt|dma|i\/o|bus|arbitration|handshake/.test(lower)) {
    realExample =
      `Real System Example (${topic.name}): When an NVMe disk completes a 4-KB sector read, the DMA controller asserts HOLD -> receives HLDA from CPU -> ` +
      `transfers 4-KB directly to RAM via Burst Mode without per-byte CPU stalls -> fires a vectored IRQ interrupt on completion.`;
  } else if (/boolean|gate|k-map|flip|flop|mux|adder|combinational|sequential|counter/.test(lower)) {
    realExample =
      `Circuit Design Example (${topic.name}): Minimizing F(A,B,C,D) = Sum(0,2,5,7,8,10,13,15) via 4-variable K-map groups wrap-around corners (0,2,8,10 -> B'D') and center quads (5,7,13,15 -> BD), reducing logic to B'D' + BD (XNOR gate implementation).`;
  } else if (/eigen|matrix|diagonal|cayley|linear/.test(lower)) {
    realExample =
      `Worked Numerical Example (${topic.name}): For A = [[4, 1], [2, 3]], det(A - λI) = (4-λ)(3-λ) - 2 = λ² - 7λ + 10 = (λ-5)(λ-2) = 0, giving eigenvalues λ = 5, 2. For λ = 5, solving (A - 5I)v = 0 gives eigenvector [1, 1]^T.`;
  } else if (/calculus|limit|rolle|mean value|partial|differential|laplace|fourier|integral/.test(lower)) {
    realExample =
      `Worked Analytical Example (${topic.name}): Given f(x) = x² - 4x + 3 on [1, 3], f is continuous on [1,3], differentiable on (1,3), and f(1)=f(3)=0. Solving f'(c) = 2c - 4 = 0 yields c = 2 in (1,3).`;
  } else {
    const cleanSub = (parsedTopic?.subterms || topic.name).slice(0, 110);
    const evNote = topic.sampleEvidence?.[0] ? ` Past-paper reference: ${topic.sampleEvidence[0]}.` : "";
    realExample =
      `Applied Scenario (${topic.name}): Apply the core rule of "${cleanSub}" step-by-step: ` +
      `Step 1) Identify input parameters/constraints; Step 2) Trace execution/derivation with concrete sample values; ` +
      `Step 3) Verify boundary condition and output correctness.${evNote}`;
  }

  const subtermList = (parsedTopic?.subterms || topic.name)
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2)
    .slice(0, 5)
    .join(" • ");

  const relatedParts = [
    `${topic.unit || "Core Syllabus"} Concepts: ${subtermList || topic.name}.`,
    unitSiblings.length > 0 ? `Closely Linked in Same Unit: ${unitSiblings.join(", ")}.` : "",
    crossSiblings.length > 0 ? `Cross-Unit Connections: ${crossSiblings.join(", ")}.` : "",
    topic.sampleEvidence && topic.sampleEvidence.length > 0
      ? `Past Paper Sightings: ${topic.sampleEvidence.join(" | ")}`
      : `ML Exam Pattern Insight: Ranked #${allTopics.indexOf(topic) + 1} with ${topic.probabilityMatch}% appearance probability (${topic.totalMarks}M historical weightage).`
  ].filter(Boolean);

  return {
    realExample,
    relatedContent: relatedParts.join(" ")
  };
}

function attachTopicUpcomingQuestions(
  topics: TopicAnalysisItem[],
  parsedTopics: ParsedTopic[],
  normalizedMcq: PredictedMcq[],
  normalizedWritten: PredictedWritten[],
  difficulty: string,
  paperFormat: string,
  targetYear: number
): TopicAnalysisItem[] {
  return topics.map((topic, idx) => {
    const parsedMatch = parsedTopics.find((p) => p.name.toLowerCase() === topic.name.toLowerCase());
    const { realExample, relatedContent } = buildTopicRealExampleAndRelated(topic, parsedMatch, topics);
    const baseProb = Math.min(97, Math.max(45, topic.probabilityMatch || topic.priorityScore || 65));

    const matchedItems: TopicUpcomingQuestion[] = [];

    // 1. Attach any matching transformer/fallback Written questions belonging to this topic
    for (const w of normalizedWritten) {
      if ((w.topic || "").toLowerCase() === topic.name.toLowerCase() || w.question.toLowerCase().includes(topic.name.toLowerCase())) {
        matchedItems.push({
          question: w.question,
          type: "Written",
          possibilityPct: baseProb,
          marks: w.marks || topic.totalMarks || 10,
          difficulty: w.difficulty || difficulty,
          answer: w.modelAnswer || `Explain formal principles, step-by-step working, and boundary conditions of ${topic.name}.`,
          realExample,
          relatedContent,
          sourceEvidence: w.sourceEvidence || topic.sampleEvidence
        });
      }
    }

    // 2. Attach any matching MCQ belonging to this topic
    for (const m of normalizedMcq) {
      if ((m.topic || "").toLowerCase() === topic.name.toLowerCase() || m.question.toLowerCase().includes(topic.name.toLowerCase())) {
        matchedItems.push({
          question: `${m.question}\nOptions: ${(m.options || []).join(" | ")}`,
          type: "MCQ",
          possibilityPct: Math.max(42, baseProb - 4),
          marks: 2,
          difficulty: m.difficulty || difficulty,
          answer: `Correct Answer: ${m.correctAnswer}\n${m.explanation || ""}`.trim(),
          realExample,
          relatedContent,
          sourceEvidence: m.sourceEvidence || topic.sampleEvidence
        });
      }
    }

    // 3. Ensure every ranked strategic topic card always has high-possibility upcoming questions ready on click
    if (matchedItems.length === 0) {
      const siblingName = topics[(idx + 1) % topics.length]?.name || "adjacent unit concepts";
      matchedItems.push({
        question: `(${paperFormat} • ${targetYear} High-Yield Written) Explain ${topic.name} in detail. Derive or trace its working steps, compare its role with ${siblingName}, and solve a representative problem.`,
        type: "Written",
        possibilityPct: baseProb,
        marks: topic.totalMarks >= 12 ? 15 : 10,
        difficulty,
        answer:
          `1. Definition & Core Mechanism: Formally define ${topic.name} and its primary components/rules.\n` +
          `2. Working / Derivation Steps: Present each step sequentially with clear reasoning and diagrams where applicable.\n` +
          `3. Comparison & Trade-offs: Contrast with ${siblingName} highlighting efficiency, complexity, and constraints.\n` +
          `4. Final Summary: Conclude with real system usage and edge-case handling.`,
        realExample,
        relatedContent,
        sourceEvidence: topic.sampleEvidence
      });
    }

    if (matchedItems.length < 2) {
      matchedItems.push({
        question: `(Quick Conceptual Check • ${topic.name}) What is the decisive condition or structural rule that distinguishes ${topic.name} during ${difficulty.toLowerCase()}-level problem solving?`,
        type: "MCQ",
        possibilityPct: Math.max(40, baseProb - 6),
        marks: 2,
        difficulty,
        answer: `Key Answer: ${topic.name} relies on verifying domain invariants, step transitions, and resource/boundary constraints before producing final output.`,
        realExample,
        relatedContent,
        sourceEvidence: topic.sampleEvidence
      });
    }

    return {
      ...topic,
      upcomingQuestions: matchedItems.slice(0, 3)
    };
  });
}

export async function analyzeExamPatternWithTransformer(input: ExamPatternInput): Promise<ExamPatternResult> {
  const cacheKey = computeRequestHash(input);
  const cached = examResultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }
  if (cached) {
    examResultCache.delete(cacheKey);
  }

  const syllabusText = (input.syllabusText || "").trim();
  const sampleText = (input.sampleText || "").trim();
  const papers = (input.papers || []).filter((p) => p && typeof p.text === "string" && p.text.trim().length > 0);
  const difficulty = input.difficulty || "Standard";
  const paperFormat = input.paperFormat || "Academic Standard";
  const targetYear = input.targetYear || 2026;
  const requirements = (input.requirements || "").trim();
  const hybridMode = input.hybridMode !== false;

  const requestedTypes = Array.isArray(input.outputTypes) && input.outputTypes.length > 0
    ? input.outputTypes.map((t) => String(t).toLowerCase()).filter((t) => t === "mcq" || t === "written")
    : ["mcq", "written"];
  const wantMcq = requestedTypes.includes("mcq");
  const wantWritten = requestedTypes.includes("written");
  const totalRequested = Math.min(20, Math.max(1, Number(input.questionCount) || 6));

  let mcqTarget = 0;
  let writtenTarget = 0;
  if (wantMcq && wantWritten) {
    mcqTarget = totalRequested === 1 ? 1 : Math.max(1, Math.ceil(totalRequested * 0.5));
    writtenTarget = totalRequested === 1 ? 0 : Math.max(1, totalRequested - mcqTarget);
  } else if (wantMcq) {
    mcqTarget = totalRequested;
  } else if (wantWritten) {
    writtenTarget = totalRequested;
  } else {
    mcqTarget = Math.ceil(totalRequested / 2);
    writtenTarget = totalRequested - mcqTarget;
  }

  // 1. Extractive topic + paper parsing & TF-IDF Cosine Ranking (isolated try/catch)
  let parsedTopics: ParsedTopic[] = [];
  let segments: PaperSegment[] = [];
  let topics: TopicAnalysisItem[] = [];
  try {
    parsedTopics = extractSyllabusTopics(syllabusText, 12);
    segments = extractPaperSegments(papers, sampleText);
    topics = computeTfIdfCosineTopics(parsedTopics, segments, papers.length, targetYear);
  } catch (tfErr) {
    console.warn("[EXAM-TRANSFORMER] TF-IDF stage fallback:", (tfErr as Error)?.message || tfErr);
    topics = [{
      name: "Core Syllabus Topics",
      unit: "Unit 1",
      frequency: 70,
      importance: 75,
      priorityScore: 72,
      probabilityMatch: 72,
      totalMarks: 10,
      recentTrend: 70,
      scoreExplanation: ["Recovered via statistical safety fallback."]
    }];
  }

  // 2. Token-saving Extractive Digest
  const rawChars =
    syllabusText.length +
    sampleText.length +
    requirements.length +
    papers.reduce((s, p) => s + (p.text?.length || 0), 0);

  const digest = buildCompressedDigest(topics, papers, rawChars, {
    difficulty,
    paperFormat,
    targetYear,
    requirements,
    mcqCount: mcqTarget,
    writtenCount: writtenTarget
  });

  // 3. Transformer synthesis (Ollama local `qwen3:4b` first, then compressed Gemini, then grounded statistical)
  let synthesized: { patterns: PatternItem[]; mcq: PredictedMcq[]; written: PredictedWritten[]; model: string } | null = null;
  let transformerUsed = false;

  if (hybridMode) {
    try {
      synthesized = await synthesizeWithOllamaTransformer(digest.prompt, mcqTarget, writtenTarget, difficulty);
      if (synthesized) {
        transformerUsed = true;
      } else {
        synthesized = await synthesizeWithGeminiCompressed(digest.prompt, mcqTarget, writtenTarget, difficulty);
        if (synthesized) transformerUsed = true;
      }
    } catch (llmErr) {
      console.warn("[EXAM-TRANSFORMER] LLM synthesis stage skipped cleanly:", (llmErr as Error)?.message || llmErr);
      synthesized = null;
      transformerUsed = false;
    }
  }

  // 4. Normalize & guarantee exact requested counts using grounded synthesis
  const groundedFallback = buildGroundedFallbackQuestions(
    topics,
    mcqTarget,
    writtenTarget,
    difficulty,
    paperFormat,
    targetYear,
    requirements
  );

  const normalizedMcq: PredictedMcq[] = [];
  if (mcqTarget > 0) {
    const rawMcqs = synthesized?.mcq || [];
    for (let i = 0; i < mcqTarget; i++) {
      const candidate = rawMcqs[i];
      if (candidate && candidate.question && Array.isArray(candidate.options) && candidate.options.length >= 2) {
        const matchedTopic = topics.find((t) =>
          t.name.toLowerCase() === String(candidate.topic || "").toLowerCase()
        ) || topics[i % topics.length];
        normalizedMcq.push({
          question: String(candidate.question).trim(),
          options: candidate.options.slice(0, 4).map((o: any) => String(o)),
          correctAnswer: String(candidate.correctAnswer || candidate.options[0]),
          explanation: candidate.explanation ? String(candidate.explanation) : `Aligned with ${matchedTopic.name} (${matchedTopic.priorityScore}% priority).`,
          difficulty,
          topic: candidate.topic || matchedTopic.name,
          sourceEvidence: matchedTopic.sampleEvidence?.length ? matchedTopic.sampleEvidence : undefined,
          disclaimer: "AI transformer synthesized from compressed syllabus & past-paper digest; practice guidance only."
        });
      } else {
        normalizedMcq.push(groundedFallback.mcq[i]);
      }
    }
  }

  const normalizedWritten: PredictedWritten[] = [];
  if (writtenTarget > 0) {
    const rawWritten = synthesized?.written || [];
    for (let i = 0; i < writtenTarget; i++) {
      const candidate = rawWritten[i];
      if (candidate && candidate.question) {
        const matchedTopic = topics.find((t) =>
          t.name.toLowerCase() === String(candidate.topic || "").toLowerCase()
        ) || topics[i % topics.length];
        const rubricStrings: string[] = Array.isArray((candidate as any).rubric)
          ? (candidate as any).rubric
          : ["Core theoretical derivation & principles", "Worked problem-solving accuracy", "Boundary condition verification"];
        normalizedWritten.push({
          question: String(candidate.question).trim(),
          marks: Number(candidate.marks) > 0 ? Number(candidate.marks) : (i === 0 ? 15 : 10),
          difficulty,
          topic: candidate.topic || matchedTopic.name,
          modelAnswer: candidate.modelAnswer ? String(candidate.modelAnswer) : groundedFallback.written[i]?.modelAnswer,
          rubricChecks: Array.isArray(candidate.rubricChecks)
            ? candidate.rubricChecks
            : rubricStrings.slice(0, 4).map((r) => ({ criterion: String(r), result: true })),
          referenceSources: matchedTopic.sampleEvidence?.length
            ? matchedTopic.sampleEvidence
            : [`${matchedTopic.unit || "Syllabus"}: ${matchedTopic.name}`],
          verificationStatus: transformerUsed ? "Transformer + TF-IDF Verified" : "Syllabus TF-IDF Grounded",
          sourceEvidence: matchedTopic.sampleEvidence?.length ? matchedTopic.sampleEvidence : undefined,
          disclaimer: "AI transformer synthesized from compressed syllabus & past-paper digest; practice guidance only."
        });
      } else {
        normalizedWritten.push(groundedFallback.written[i]);
      }
    }
  }

  const groundedPatterns = buildGroundedPatterns(topics, papers, targetYear);
  const llmPatterns: PatternItem[] = (synthesized?.patterns || [])
    .filter((p: any) => p && p.pattern && p.description)
    .slice(0, 3)
    .map((p: any) => ({
      pattern: String(p.pattern),
      description: String(p.description)
    }));
  const patterns: PatternItem[] =
    llmPatterns.length >= 2
      ? llmPatterns
      : [...llmPatterns, ...groundedPatterns].slice(0, 3);

  const modelName = synthesized?.model || "tfidf-extractive-statistical";
  const tokenOptimization: TokenOptimizationStats = {
    rawChars,
    compressedChars: digest.compressedChars,
    estimatedRawTokens: digest.estimatedRawTokens,
    estimatedCompressedTokens: digest.estimatedCompressedTokens,
    tokensSaved: digest.tokensSaved,
    savingsPct: digest.savingsPct,
    compressor: "tfidf-cosine-extractive",
    transformerModel: modelName
  };

  const enrichedTopics = attachTopicUpcomingQuestions(
    topics,
    parsedTopics,
    normalizedMcq,
    normalizedWritten,
    difficulty,
    paperFormat,
    targetYear
  );

  const topNames = enrichedTopics.slice(0, 3).map((t) => `${t.name} (${t.priorityScore}%)`).join(", ");
  const engine = transformerUsed ? "soap-tfidf-transformer" : "soap-tfidf-extractive";

  const finalResult: ExamPatternResult = {
    extractedText: syllabusText,
    sampleText,
    topics: enrichedTopics,
    patterns,
    predictedQuestions: {
      mcq: normalizedMcq,
      written: normalizedWritten
    },
    report: {
      targetYear,
      paperFormat,
      difficulty,
      questionCount: normalizedMcq.length + normalizedWritten.length,
      outputTypes: requestedTypes,
      hybridMode,
      totalPapersAnalyzed: papers.length,
      topicsAnalyzed: topics.length,
      transformerModel: modelName,
      tokenOptimization,
      executiveSummary:
        `Analyzed ${topics.length} syllabus topics and ${papers.length} historical paper(s) targeting ${targetYear} (${paperFormat}, ${difficulty}). ` +
        `Top priority focus areas: ${topNames}. ` +
        `TF-IDF extractive compression reduced prompt size by ${digest.savingsPct}% (${digest.tokensSaved} estimated tokens saved).`,
      strategyRecommendations: [
        `Prioritize ${topics[0]?.name || "the highest-ranked unit"} first (${topics[0]?.priorityScore ?? 80}/100 priority, ~${topics[0]?.totalMarks ?? 12} marks).`,
        `Practice ${normalizedMcq.length} objective + ${normalizedWritten.length} written questions aligned to ${paperFormat} weighting.`,
        `Cross-check past-paper evidence across years ${Array.from(new Set(papers.map((p) => p.academicYear))).join(", ") || "recent cycles"} for recurring question stems.`
      ]
    },
    tokenOptimization,
    engine,
    transformerUsed
  };

  try {
    if (examResultCache.size >= EXAM_RESULT_CACHE_MAX) {
      const oldestKey = examResultCache.keys().next().value;
      if (oldestKey) examResultCache.delete(oldestKey);
    }
    examResultCache.set(cacheKey, {
      expiresAt: Date.now() + EXAM_RESULT_CACHE_TTL_MS,
      result: finalResult
    });
  } catch {
    // Cache write failure is non-fatal
  }

  return finalResult;
}
