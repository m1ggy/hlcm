"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { addStarterChecklistsAction } from "@/lib/actions/service-checklists";
import { Button } from "@/components/ui/button";

/** Adds the CILA Step I and Step II checklists this workspace doesn't have yet. */
export function AddStarterChecklistsButton({ variant = "outline" }: { variant?: "default" | "outline" }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  return (
    <Button
      variant={variant}
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          const r = await addStarterChecklistsAction();
          if (!r.ok) return void toast.error(r.error);
          toast.success(r.data.length ? `Added ${r.data.join(" and ")}` : "You already have the starter checklists");
          router.refresh();
        })
      }
    >
      Add starter checklists
    </Button>
  );
}
