"use client";

import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";

/** A date box that opens that day's page (`basePath?date=`, after any other `query`). */
export function DateJump({ value, max, basePath = "/eod", query }: { value: string; max: string; basePath?: string; query?: string }) {
  const router = useRouter();
  return (
    <Input
      type="date"
      aria-label="Go to a date"
      className="w-40"
      max={max}
      defaultValue={value}
      onChange={(e) => e.target.value && router.push(`${basePath}?${query ? `${query}&` : ""}date=${e.target.value}`)}
    />
  );
}
