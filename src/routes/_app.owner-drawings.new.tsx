import { createFileRoute } from "@tanstack/react-router";
import { OwnerDrawingCreatePage } from "@/components/owner-drawings/owner-drawing-create-page";

export const Route = createFileRoute("/_app/owner-drawings/new")({
  head: () => ({ meta: [{ title: "تسجيل مسحوبات المالك — Vortex ERP" }] }),
  component: OwnerDrawingCreatePage,
});
