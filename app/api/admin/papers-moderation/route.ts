import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/mongodb";
import Paper from "@/models/Paper";
import { verifyAdminRequest } from "@/lib/security";
import { mockPapers } from "@/lib/mockDb";
import mongoose from "mongoose";

export const dynamic = "force-dynamic";

interface VerificationPaperRecord {
  _id: string;
  paperId: string;
  title: string;
  description: string;
  examType: string;
  stream: string;
  section: string;
  subject: string;
  syllabus: string;
  year: number;
  fileName: string;
  fileType: string;
  fileSize: number;
  uploaderName: string;
  uploaderEmail: string;
  uploaderId?: string;
  isApproved: boolean;
  approvedAt?: string | Date | null;
  approvedBy?: string;
  rejectionReason?: string;
  createdAt: string | Date;
}

function getSessionUser(req: NextRequest) {
  try {
    const header = req.headers.get("x-session-user");
    if (header) {
      const parsed = JSON.parse(decodeURIComponent(header));
      return parsed?.user || parsed;
    }
  } catch {}
  return null;
}

function isAuthorizedAdmin(req: NextRequest): boolean {
  return verifyAdminRequest(req).authorized;
}

// Track sample seed IDs dismissed/deleted in this runtime so they don't resurface
const g = globalThis as typeof globalThis & { __dismissedSeedPaperIds?: Set<string> };
if (!g.__dismissedSeedPaperIds) {
  g.__dismissedSeedPaperIds = new Set<string>();
}
const dismissedSeedIds = g.__dismissedSeedPaperIds;

// Fallback seed papers for verification testing when not already in DB/dismissed
const SAMPLE_VERIFICATION_PAPERS: VerificationPaperRecord[] = [
  {
    _id: "verify-p1",
    paperId: "PAPER-GATE-2023-CS",
    title: "GATE 2023 Computer Science & IT Official Paper",
    description: "Official GATE paper with multi-choice and numerical questions, extracted syllabus units.",
    examType: "GATE",
    stream: "gate",
    section: "GATE",
    subject: "Computer Science",
    syllabus: "Module 1: Data Structures & Algorithms, Module 2: DBMS & SQL, Module 3: Computer Networks",
    year: 2023,
    fileName: "GATE_CS_2023_Official.pdf",
    fileType: "application/pdf",
    fileSize: 2450000,
    uploaderName: "Yogesh Verma",
    uploaderEmail: "yogesh@gmail.com",
    isApproved: false,
    createdAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
  },
  {
    _id: "verify-p2",
    paperId: "PAPER-CBSE-12-CHEM-24",
    title: "CBSE Class 12 Chemistry Annual Board Paper",
    description: "Complete Chemistry question paper with organic mechanisms and chemical kinetics.",
    examType: "CBSE",
    stream: "cbse",
    section: "CBSE",
    subject: "Chemistry",
    syllabus: "Unit 1: Solutions, Unit 2: Electrochemistry, Unit 3: Chemical Kinetics, Unit 4: Coordination Compounds",
    year: 2024,
    fileName: "CBSE_Class12_Chemistry_2024.pdf",
    fileType: "application/pdf",
    fileSize: 1840000,
    uploaderName: "Sonu Patel",
    uploaderEmail: "sonu@gmail.com",
    isApproved: false,
    createdAt: new Date(Date.now() - 8 * 3600 * 1000).toISOString(),
  },
  {
    _id: "verify-p3",
    paperId: "PAPER-UPSC-PRELIMS-24",
    title: "UPSC CSE Prelims General Studies Paper 1",
    description: "Full question paper with answer hints on Polity, History, Economy and Ecology.",
    examType: "UPSC",
    stream: "upsc",
    section: "UPSC",
    subject: "General Studies",
    syllabus: "Polity & Constitution, History of India, Physical & Economic Geography, General Science",
    year: 2024,
    fileName: "UPSC_Prelims_GS1_2024.pdf",
    fileType: "application/pdf",
    fileSize: 3120000,
    uploaderName: "Aarav Sharma",
    uploaderEmail: "aarav@gmail.com",
    isApproved: false,
    createdAt: new Date(Date.now() - 14 * 3600 * 1000).toISOString(),
  },
];

function buildPaperLookupQuery(idOrPaperId: string) {
  const isObjId = mongoose.isValidObjectId(idOrPaperId);
  const seedMatch = SAMPLE_VERIFICATION_PAPERS.find(
    (s) => s._id === idOrPaperId || s.paperId === idOrPaperId
  );

  if (isObjId) {
    return { $or: [{ _id: idOrPaperId }, { paperId: idOrPaperId }] };
  }
  if (seedMatch) {
    return { $or: [{ paperId: idOrPaperId }, { paperId: seedMatch.paperId }] };
  }
  return { paperId: idOrPaperId };
}

function matchesSearch(p: any, search: string): boolean {
  if (!search) return true;
  const s = search.toLowerCase();
  return Boolean(
    (p.title && String(p.title).toLowerCase().includes(s)) ||
      (p.subject && String(p.subject).toLowerCase().includes(s)) ||
      (p.section && String(p.section).toLowerCase().includes(s)) ||
      (p.examType && String(p.examType).toLowerCase().includes(s)) ||
      (p.uploaderName && String(p.uploaderName).toLowerCase().includes(s)) ||
      (p.paperId && String(p.paperId).toLowerCase().includes(s))
  );
}

// GET /api/admin/papers-moderation
export async function GET(req: NextRequest) {
  if (!isAuthorizedAdmin(req)) {
    return NextResponse.json(
      { success: false, message: "Unauthorized - Admin access required." },
      { status: 401 }
    );
  }
  try {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") || "all"; // 'pending' | 'approved' | 'all'
    const search = (searchParams.get("search") || "").trim().toLowerCase();

    let papersList: any[] = [];
    let pendingCount = 0;
    let approvedCount = 0;

    try {
      await dbConnect();

      const query: any = {};
      if (status === "pending") query.isApproved = false;
      else if (status === "approved") query.isApproved = true;

      if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        query.$or = [
          { title: { $regex: escaped, $options: "i" } },
          { subject: { $regex: escaped, $options: "i" } },
          { section: { $regex: escaped, $options: "i" } },
          { examType: { $regex: escaped, $options: "i" } },
          { uploaderName: { $regex: escaped, $options: "i" } },
          { paperId: { $regex: escaped, $options: "i" } },
        ];
      }

      const [dbPapers, dbPending, dbApproved, existingSeedPapers] = await Promise.all([
        Paper.find(query).sort({ createdAt: -1 }).select("-fileData").lean().exec(),
        Paper.countDocuments({ isApproved: false }),
        Paper.countDocuments({ isApproved: true }),
        Paper.find({
          paperId: { $in: SAMPLE_VERIFICATION_PAPERS.map((s) => s.paperId) },
        })
          .select("paperId")
          .lean()
          .exec(),
      ]);

      papersList = dbPapers as any[];
      pendingCount = dbPending;
      approvedCount = dbApproved;

      // Only show unpersisted, non-dismissed sample verification papers if DB has no pending items yet
      const persistedSeedIds = new Set(
        (existingSeedPapers as any[]).map((p) => String(p.paperId))
      );
      const activeSeeds = SAMPLE_VERIFICATION_PAPERS.filter(
        (s) => !persistedSeedIds.has(s.paperId) && !dismissedSeedIds.has(s._id) && !dismissedSeedIds.has(s.paperId)
      );

      if (dbPending === 0 && activeSeeds.length > 0) {
        const pendingSeeds = activeSeeds.filter((p) => !p.isApproved);
        pendingCount += pendingSeeds.length;
        approvedCount += activeSeeds.filter((p) => p.isApproved).length;

        if (status === "pending" || status === "all") {
          const matchingSeeds = activeSeeds.filter(
            (p) => (status === "all" || !p.isApproved) && matchesSearch(p, search)
          );
          papersList = [...matchingSeeds, ...papersList];
        }
      }
    } catch (dbErr) {
      console.warn("[Admin Papers Moderation] DB unavailable, using mock data:", dbErr);

      const activeSeeds = SAMPLE_VERIFICATION_PAPERS.filter(
        (s) =>
          !dismissedSeedIds.has(s._id) &&
          !dismissedSeedIds.has(s.paperId) &&
          !mockPapers.some((m: any) => m.paperId === s.paperId)
      );
      let allPapers: any[] = [...activeSeeds, ...mockPapers];

      pendingCount = allPapers.filter((p) => !p.isApproved).length;
      approvedCount = allPapers.filter((p) => p.isApproved).length;

      if (status === "pending") {
        allPapers = allPapers.filter((p) => !p.isApproved);
      } else if (status === "approved") {
        allPapers = allPapers.filter((p) => p.isApproved);
      }

      if (search) {
        allPapers = allPapers.filter((p) => matchesSearch(p, search));
      }

      papersList = allPapers;
    }

    return NextResponse.json({
      success: true,
      papers: papersList,
      stats: {
        total: pendingCount + approvedCount,
        pendingCount,
        approvedCount,
      },
      statusFilter: status,
    });
  } catch (error: any) {
    console.error("[Admin Papers Moderation GET] Error:", error);
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}

// POST /api/admin/papers-moderation - Admin Create Paper (CRUD Create)
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!isAuthorizedAdmin(req)) {
      return NextResponse.json(
        { success: false, message: "Unauthorized - Admin access required." },
        { status: 401 }
      );
    }

    const sessionUser = getSessionUser(req);
    const title = String(body.title || "").trim();
    if (!title) {
      return NextResponse.json(
        { success: false, message: "Paper title is required." },
        { status: 400 }
      );
    }

    const section = String(body.section || body.examType || "CBSE").trim();
    const examType = String(body.examType || section).trim();
    const stream = String(body.stream || section).trim().toLowerCase();
    const subject = String(body.subject || section).trim();
    const syllabus = String(body.syllabus || "").trim();
    const description = String(body.description || "").trim();
    const year = Number(body.year) || new Date().getFullYear();
    const fileName = String(body.fileName || `${title.replace(/\s+/g, "_")}.pdf`).trim();
    const fileType = String(body.fileType || "application/pdf").trim();
    const fileSize = Number(body.fileSize) || 0;
    const fileData = String(body.fileData || "");
    const isApproved = body.isApproved !== undefined ? Boolean(body.isApproved) : true;
    const adminName = String(body.adminName || sessionUser?.name || "Administrator");
    const paperId = `PAPER-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

    try {
      await dbConnect();
      const created = await Paper.create({
        paperId,
        title,
        description,
        examType,
        stream,
        section,
        subject,
        syllabus,
        year,
        fileName,
        fileType,
        fileSize,
        fileData,
        uploaderId: sessionUser?.id || "admin-moderation",
        uploaderName: String(body.uploaderName || adminName),
        uploaderEmail: String(body.uploaderEmail || sessionUser?.email || ""),
        isApproved,
        approvedAt: isApproved ? new Date() : null,
        approvedBy: isApproved ? adminName : "",
      });

      const { fileData: _fd, ...safePaper } = created.toObject();
      return NextResponse.json(
        {
          success: true,
          message: isApproved
            ? "Paper created and published to Paper Repository!"
            : "Paper created in pending verification queue.",
          paper: safePaper,
        },
        { status: 201 }
      );
    } catch (dbErr) {
      console.warn("[Admin Papers Moderation POST] DB unavailable, using mockDb:", dbErr);
      const mockEntry: any = {
        _id: paperId,
        paperId,
        title,
        description,
        examType,
        stream,
        section,
        subject,
        syllabus,
        year,
        fileName,
        fileType,
        fileSize,
        uploaderName: String(body.uploaderName || adminName),
        uploaderEmail: String(body.uploaderEmail || ""),
        downloads: 0,
        isApproved,
        approvedAt: isApproved ? new Date().toISOString() : null,
        approvedBy: isApproved ? adminName : "",
        createdAt: new Date().toISOString(),
      };
      mockPapers.unshift(mockEntry);
      return NextResponse.json(
        { success: true, message: "Paper created successfully (offline mode).", paper: mockEntry },
        { status: 201 }
      );
    }
  } catch (error: any) {
    console.error("[Admin Papers Moderation POST] Error:", error);
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}

async function dispatchModerationNotification(updatedPaper: any, action: "approve" | "reject", verifiedBy: string, rejectionReason?: string) {
  try {
    const { createNotification } = await import("@/lib/services/notificationService");
    const User = (await import("@/models/User")).default;

    let targetUserId = updatedPaper.uploaderId ? String(updatedPaper.uploaderId) : "";
    let targetEmail = updatedPaper.uploaderEmail || "";

    if ((!targetUserId || targetUserId === "student" || targetUserId.startsWith("anon-")) && targetEmail) {
      const userDoc = (await User.findOne({ email: targetEmail }).select("_id email").lean()) as { _id: any; email?: string } | null;
      if (userDoc) {
        targetUserId = String(userDoc._id);
        targetEmail = userDoc.email || targetEmail;
      }
    }

    if (!targetEmail && targetUserId && mongoose.isValidObjectId(targetUserId)) {
      const userDoc = (await User.findById(targetUserId).select("_id email").lean()) as { _id: any; email?: string } | null;
      if (userDoc) {
        targetEmail = userDoc.email || "";
      }
    }

    const refId =
      updatedPaper.paperId ||
      (updatedPaper._id ? `PAP-${String(updatedPaper._id).slice(-6).toUpperCase()}` : "PAP-REF");
    const isApprove = action === "approve";

    const notifTitle = isApprove
      ? `✅ Paper Approved: Ref #${refId}`
      : `⚠️ Paper Review Notice: Ref #${refId}`;

    const notifMessage = isApprove
      ? `Congratulations! Your uploaded past paper "${updatedPaper.title}" (Ref #${refId}) has been verified & approved by ${verifiedBy}. It is now published live in the Paper Repository for all students to access!`
      : `Your submitted paper "${updatedPaper.title}" (Ref #${refId}) was reviewed by ${verifiedBy}. Status: Rejected. Reason: ${rejectionReason || "Does not meet verification quality guidelines"}. Please check and resubmit.`;

    await createNotification({
      userId: targetUserId || targetEmail || "student",
      recipientEmail: targetEmail,
      recipientName: updatedPaper.uploaderName || "Student",
      senderId: "admin-moderation",
      senderName: verifiedBy,
      title: notifTitle,
      message: notifMessage,
      category: isApprove ? "achievement" : "system",
      priority: "high",
      actionUrl: "/?step=community",
    });
  } catch (notifErr) {
    console.warn("[Admin Papers Moderation] Failed to send notification to uploader:", notifErr);
  }
}

// PATCH /api/admin/papers-moderation - Approve, Reject, Update, or Delete Paper
export async function PATCH(req: NextRequest) {
  try {
    const sessionUser = getSessionUser(req);
    const body = await req.json();
    const { paperId, action, rejectionReason, adminName, updates } = body;

    if (!paperId || !action) {
      return NextResponse.json(
        { success: false, message: "paperId and action ('approve' | 'reject' | 'update' | 'delete') are required." },
        { status: 400 }
      );
    }

    if (!isAuthorizedAdmin(req)) {
      return NextResponse.json(
        { success: false, message: "Unauthorized - Admin access required." },
        { status: 401 }
      );
    }

    const verifiedBy = adminName || sessionUser?.name || "Administrator";
    let updatedPaper: any = null;

    try {
      await dbConnect();
      const query = buildPaperLookupQuery(paperId);
      const seedMatch = SAMPLE_VERIFICATION_PAPERS.find(
        (s) => s._id === paperId || s.paperId === paperId
      );

      if (action === "approve") {
        updatedPaper = await Paper.findOneAndUpdate(
          query,
          {
            $set: {
              isApproved: true,
              approvedAt: new Date(),
              approvedBy: verifiedBy,
              rejectionReason: "",
            },
          },
          { new: true }
        ).select("-fileData");
      } else if (action === "reject") {
        updatedPaper = await Paper.findOneAndUpdate(
          query,
          {
            $set: {
              isApproved: false,
              approvedAt: null,
              rejectionReason: rejectionReason || "Does not meet verification quality guidelines",
            },
          },
          { new: true }
        ).select("-fileData");
      } else if (action === "update") {
        const patchFields: Record<string, any> = {};
        const src = updates || body;
        if (src.title !== undefined) patchFields.title = String(src.title).trim();
        if (src.description !== undefined) patchFields.description = String(src.description).trim();
        if (src.subject !== undefined) patchFields.subject = String(src.subject).trim();
        if (src.syllabus !== undefined) patchFields.syllabus = String(src.syllabus).trim();
        if (src.section !== undefined) {
          patchFields.section = String(src.section).trim();
          patchFields.stream = String(src.stream || src.section).trim().toLowerCase();
        }
        if (src.examType !== undefined) patchFields.examType = String(src.examType).trim();
        if (src.stream !== undefined) patchFields.stream = String(src.stream).trim().toLowerCase();
        if (src.year !== undefined) patchFields.year = Number(src.year);
        if (src.fileName !== undefined) patchFields.fileName = String(src.fileName).trim();
        if (src.isApproved !== undefined) {
          patchFields.isApproved = Boolean(src.isApproved);
          if (patchFields.isApproved) {
            patchFields.approvedAt = new Date();
            patchFields.approvedBy = verifiedBy;
            patchFields.rejectionReason = "";
          }
        }

        updatedPaper = await Paper.findOneAndUpdate(
          query,
          { $set: patchFields },
          { new: true }
        ).select("-fileData");
      } else if (action === "delete") {
        const deleted = await Paper.findOneAndDelete(query).select("-fileData");
        if (seedMatch) {
          dismissedSeedIds.add(seedMatch._id);
          dismissedSeedIds.add(seedMatch.paperId);
        }
        dismissedSeedIds.add(String(paperId));
        return NextResponse.json({
          success: true,
          message: deleted ? "Paper deleted from archive." : "Paper removed from moderation queue.",
          paper: deleted || null,
        });
      }

      // If sample seed paper wasn't in MongoDB yet, persist it now for approve/reject/update
      if (!updatedPaper && seedMatch && (action === "approve" || action === "reject" || action === "update")) {
        let resolvedUserId = "";
        let resolvedUserEmail = seedMatch.uploaderEmail || "";
        try {
          const User = (await import("@/models/User")).default;
          const foundUser = (await User.findOne({ email: seedMatch.uploaderEmail })
            .select("_id email")
            .lean()) as { _id: any; email?: string } | null;
          if (foundUser) {
            resolvedUserId = String(foundUser._id);
            resolvedUserEmail = foundUser.email || resolvedUserEmail;
          }
        } catch {}

        const src = updates || body;
        const willApprove =
          action === "approve" ? true : action === "reject" ? false : Boolean(src.isApproved ?? seedMatch.isApproved);

        updatedPaper = await Paper.findOneAndUpdate(
          { paperId: seedMatch.paperId },
          {
            $set: {
              paperId: seedMatch.paperId,
              title: src.title ? String(src.title).trim() : seedMatch.title,
              description: src.description !== undefined ? String(src.description).trim() : seedMatch.description,
              examType: src.examType || src.section || seedMatch.examType,
              stream: (src.stream || src.section || seedMatch.stream).toLowerCase(),
              section: src.section || seedMatch.section,
              subject: src.subject || seedMatch.subject,
              syllabus: src.syllabus !== undefined ? String(src.syllabus).trim() : seedMatch.syllabus,
              year: src.year ? Number(src.year) : seedMatch.year,
              fileName: src.fileName || seedMatch.fileName,
              fileType: seedMatch.fileType,
              fileSize: seedMatch.fileSize,
              uploaderName: seedMatch.uploaderName,
              uploaderEmail: resolvedUserEmail,
              uploaderId: resolvedUserId || "student",
              isApproved: willApprove,
              approvedAt: willApprove ? new Date() : null,
              approvedBy: willApprove ? verifiedBy : "",
              rejectionReason:
                action === "reject"
                  ? rejectionReason || "Does not meet verification quality guidelines"
                  : "",
            },
          },
          { upsert: true, new: true }
        ).select("-fileData");
      }

      if (!updatedPaper) {
        return NextResponse.json(
          { success: false, message: "Paper not found." },
          { status: 404 }
        );
      }

      if (action === "approve" || action === "reject") {
        await dispatchModerationNotification(updatedPaper, action, verifiedBy, rejectionReason);
      }

      return NextResponse.json({
        success: true,
        message:
          action === "approve"
            ? "Paper successfully verified and published to Community Archive!"
            : action === "reject"
            ? "Paper rejected and marked with verification feedback."
            : "Paper details updated successfully.",
        paper: updatedPaper,
      });
    } catch (dbErr) {
      console.warn("[Admin Papers Moderation] DB update failed, falling back to mock update:", dbErr);

      if (action === "delete") {
        const mIdx = mockPapers.findIndex((p: any) => p._id === paperId || p.paperId === paperId);
        if (mIdx !== -1) mockPapers.splice(mIdx, 1);
        dismissedSeedIds.add(String(paperId));
        const seedMatch = SAMPLE_VERIFICATION_PAPERS.find((s) => s._id === paperId || s.paperId === paperId);
        if (seedMatch) {
          dismissedSeedIds.add(seedMatch._id);
          dismissedSeedIds.add(seedMatch.paperId);
        }
        return NextResponse.json({ success: true, message: "Paper deleted (offline mode)." });
      }

      const target: any = [...SAMPLE_VERIFICATION_PAPERS, ...mockPapers].find(
        (p: any) => p._id === paperId || p.paperId === paperId
      );

      if (!target) {
        return NextResponse.json({ success: false, message: "Paper not found." }, { status: 404 });
      }

      if (action === "approve") {
        target.isApproved = true;
        target.approvedAt = new Date().toISOString();
        target.approvedBy = verifiedBy;
        target.rejectionReason = "";
      } else if (action === "reject") {
        target.isApproved = false;
        target.rejectionReason = rejectionReason || "Does not meet quality standards";
      } else if (action === "update") {
        const src = updates || body;
        if (src.title !== undefined) target.title = String(src.title).trim();
        if (src.description !== undefined) target.description = String(src.description).trim();
        if (src.subject !== undefined) target.subject = String(src.subject).trim();
        if (src.syllabus !== undefined) target.syllabus = String(src.syllabus).trim();
        if (src.section !== undefined) target.section = String(src.section).trim();
        if (src.examType !== undefined) target.examType = String(src.examType).trim();
        if (src.stream !== undefined) target.stream = String(src.stream).trim().toLowerCase();
        if (src.year !== undefined) target.year = Number(src.year);
        if (src.isApproved !== undefined) target.isApproved = Boolean(src.isApproved);
      }

      if (action === "approve" || action === "reject") {
        await dispatchModerationNotification(target, action, verifiedBy, rejectionReason);
      }

      return NextResponse.json({
        success: true,
        message: `Paper ${action}d successfully (offline mode).`,
        paper: target,
      });
    }
  } catch (error: any) {
    console.error("[Admin Papers Moderation PATCH] Error:", error);
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}

// PUT /api/admin/papers-moderation - Alias for CRUD Update
export async function PUT(req: NextRequest) {
  const clone = req.clone();
  const body = await clone.json().catch(() => ({}));
  const patchedReq = new NextRequest(req.url, {
    method: "PATCH",
    headers: req.headers,
    body: JSON.stringify({ ...body, action: body.action || "update" }),
  });
  return PATCH(patchedReq);
}

// DELETE /api/admin/papers-moderation?paperId=... - CRUD Delete
export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const paperId = searchParams.get("paperId") || searchParams.get("id");
  if (!paperId) {
    return NextResponse.json({ success: false, message: "paperId query parameter is required." }, { status: 400 });
  }
  const patchedReq = new NextRequest(req.url, {
    method: "PATCH",
    headers: req.headers,
    body: JSON.stringify({ paperId, action: "delete", adminName: "Administrator" }),
  });
  return PATCH(patchedReq);
}
