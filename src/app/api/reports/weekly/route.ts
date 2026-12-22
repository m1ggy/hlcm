import { NextResponse } from "next/server";
import { renderAllWeeklyReports } from "@/lib/client-weekly-report-export";
import { UnauthorizedError, ForbiddenError } from "@/lib/rbac";

// Every client's weekly report for one week, zipped (Reports → Client weekly
// reports → Download all). ?week=YYYY-MM-DD; ?quiet=1 also includes clients
// with nothing that week.
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const { bytes, filename } = await renderAllWeeklyReports(params.get("week"), { includeQuiet: params.get("quiet") === "1" });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (error instanceof ForbiddenError) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    throw error;
  }
}
