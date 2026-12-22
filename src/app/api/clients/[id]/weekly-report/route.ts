import { NextResponse } from "next/server";
import { renderClientWeeklyReport } from "@/lib/client-weekly-report-export";
import { pdfDisposition } from "@/lib/pdf-templates/options";
import { UnauthorizedError, ForbiddenError } from "@/lib/rbac";

// A client's weekly report PDF (docs/client-weekly-report-plan.md, Phase 3).
// ?week=YYYY-MM-DD (a Monday; default last week), ?inline=1 to show it in the browser.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const week = new URL(request.url).searchParams.get("week");
    const result = await renderClientWeeklyReport(id, week).catch((e) => {
      if (e instanceof UnauthorizedError || e instanceof ForbiddenError) throw e;
      if (e?.code === "P2025" || e?.name === "NotFoundError") return null;
      throw e;
    });
    if (!result) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return new NextResponse(Buffer.from(result.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${pdfDisposition(request)}; filename="${result.filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (error instanceof ForbiddenError) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    throw error;
  }
}
