import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/purchases/landed-costs")({
  beforeLoad: () => {
    throw redirect({ to: "/purchases", replace: true });
  },
  component: () => null,
});
