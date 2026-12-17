import { updateLearningOutline } from "@/src/server";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const body = await req.json().catch(() => null);
	if (!/^[A-Za-z0-9_-]+$/.test(id) || !Number.isSafeInteger(body?.revision) || !body?.edit) {
		return Response.json({ error: "目录请求无效" }, { status: 400 });
	}
	const outline = updateLearningOutline(id, body.revision, body.edit);
	return outline ? Response.json(outline) : Response.json({ error: "记录已变更或目标无效，请重新打开会话后再试。" }, { status: 409 });
}
