import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getFormTemplate } from "@/lib/actions/form-templates";
import { parseShowIf, SHOW_IF_OPS, type FormFieldType, type ShowIf } from "@/lib/form-logic";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/forms/print-button";

// A blank, paper version of a form to print and fill in by hand (or save
// as a PDF from the print dialog). Every field is shown, including the
// "only if…" ones, with a note saying when to answer them. The sheet is
// always black on white, even in dark mode, so screen and paper match.

type PrintField = {
  key: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  options: string[];
  helpText: string | null;
  showIf: ShowIf | null;
};

export default async function PrintFormPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const template = await getFormTemplate(id);
  if (!template) notFound();

  const fields: PrintField[] = template.fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type as FormFieldType,
    required: f.required,
    options: f.options,
    helpText: f.helpText,
    showIf: parseShowIf(f.showIf),
  }));
  const labelOf = new Map(fields.map((f) => [f.key, f.label]));
  const anyRequired = fields.some((f) => f.required && f.type !== "HEADING" && f.type !== "PARAGRAPH");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2" data-print-hide>
        <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/intake/forms" />}>
          <ArrowLeft className="size-4" /> Forms
        </Button>
        <div className="flex items-center gap-3">
          <p className="hidden text-sm text-muted-foreground sm:block">Prints blank. To save a PDF, pick &ldquo;Save as PDF&rdquo; in the print dialog.</p>
          <PrintButton />
        </div>
      </div>

      <article className="mx-auto max-w-3xl rounded-xl border bg-white p-8 text-[13px] leading-snug text-black shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <header className="border-b-2 border-black pb-3">
          <h1 className="text-xl font-bold">{template.name}</h1>
          {template.description && <p className="mt-1 whitespace-pre-wrap text-neutral-700">{template.description}</p>}
          {anyRequired && <p className="mt-2 text-xs text-neutral-600">* required</p>}
        </header>

        <div className="mt-4 space-y-4">
          {fields.map((f, i) => (
            <PrintableField key={f.key} f={f} note={noteFor(fields, i, labelOf)} />
          ))}
        </div>
      </article>
    </div>
  );
}

const Line = () => <div className="h-7 border-b border-neutral-500" />;
const Box = ({ round = false }: { round?: boolean }) => (
  <span aria-hidden className={`mt-0.5 inline-block size-3.5 shrink-0 border border-black ${round ? "rounded-full" : ""}`} />
);

function conditionNote(cond: ShowIf, labelOf: Map<string, string>) {
  const target = labelOf.get(cond.key);
  if (!target) return null;
  const short = target.length > 70 ? `${target.slice(0, 67)}…` : target;
  return cond.op === "filled" ? `Answer only if "${short}" is answered.` : `Answer only if "${short}" ${SHOW_IF_OPS[cond.op]} "${cond.value ?? ""}".`;
}

/**
 * The "answer only if…" note for field i. A run of fields under the same
 * condition (often a whole section) gets it once, on the first of them,
 * worded for the run, instead of on every field.
 */
function noteFor(fields: PrintField[], i: number, labelOf: Map<string, string>) {
  const f = fields[i];
  if (!f.showIf || f.type === "HEADING" || f.type === "PARAGRAPH") return null;
  const same = (a: ShowIf | null) => a !== null && a.key === f.showIf!.key && a.op === f.showIf!.op && (a.value ?? "") === (f.showIf!.value ?? "");
  const prev = fields.slice(0, i).findLast((x) => x.type !== "PARAGRAPH");
  if (prev && prev.type !== "HEADING" && same(prev.showIf)) return null;
  const next = fields.slice(i + 1).find((x) => x.type !== "PARAGRAPH");
  const run = Boolean(next && next.type !== "HEADING" && same(next.showIf));
  const note = conditionNote(f.showIf, labelOf);
  return note && run ? note.replace(/^Answer only/, "Answer the questions below only") : note;
}

function PrintableField({ f, note }: { f: PrintField; note: string | null }) {
  if (f.type === "HEADING") {
    return (
      <section className="break-after-avoid pt-2">
        <h2 className="border-b border-black pb-1 text-base font-bold">{f.label}</h2>
        {f.helpText && <p className="mt-1 whitespace-pre-wrap text-neutral-700">{f.helpText}</p>}
      </section>
    );
  }
  if (f.type === "PARAGRAPH") return <p className="whitespace-pre-wrap text-neutral-700">{f.label}</p>;

  const label = (
    <span className="font-semibold">
      {f.label}
      {f.required && " *"}
    </span>
  );

  if (f.type === "CHECKBOX") {
    return (
      <div className="break-inside-avoid">
        {note && <p className="text-xs italic text-neutral-600">{note}</p>}
        <div className="flex items-start gap-2">
          <Box />
          {label}
        </div>
        {f.helpText && <p className="ml-5.5 text-xs whitespace-pre-wrap text-neutral-600">{f.helpText}</p>}
      </div>
    );
  }

  const choice = f.type === "SELECT" || f.type === "RADIO" || f.type === "MULTI_CHECKBOX";
  return (
    <div className="break-inside-avoid space-y-1">
      {note && <p className="text-xs italic text-neutral-600">{note}</p>}
      <p>
        {label}
        {choice && <span className="text-xs text-neutral-600"> ({f.type === "MULTI_CHECKBOX" ? "check all that apply" : "check one"})</span>}
      </p>
      {f.helpText && <p className="text-xs whitespace-pre-wrap text-neutral-600">{f.helpText}</p>}

      {choice && (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 pt-0.5">
          {f.options.map((o) => (
            <li key={o} className="flex items-start gap-1.5">
              <Box round={f.type !== "MULTI_CHECKBOX"} />
              <span>{o}</span>
            </li>
          ))}
        </ul>
      )}
      {f.type === "DATE" && <p className="pt-2 tracking-widest">____ / ____ / ________</p>}
      {(f.type === "TEXT" || f.type === "EMAIL" || f.type === "PHONE" || f.type === "NUMBER") && <Line />}
      {f.type === "LONG_TEXT" && (
        <>
          <Line />
          <Line />
          <Line />
          <Line />
        </>
      )}
      {f.type === "FILE" && <p className="text-xs italic text-neutral-600">Attach copies to this form.</p>}
    </div>
  );
}
