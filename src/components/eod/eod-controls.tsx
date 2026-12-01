"use client";

import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";

/** A date box that opens that day's page (`basePath?date=`). */
export function DateJump({ value, max, basePath = "/eod" }: { value: string; max: string; basePath?: string }) {
  const router = useRouter();
  return (
    <Input
      type="date"
      aria-label="Go to a date"
      className="w-40"
      max={max}
      defaultValue={value}
      onChange={(e) => e.target.value && router.push(`${basePath}?date=${e.target.value}`)}
    />
  );
}
