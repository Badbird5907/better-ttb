import { creditWeightForCode, formatCredits, useCreditWeights } from "./utils";

const USUAL_CREDITS = 0.5;

/** A course's full name, followed by its credit only when that's unusual. */
export function CourseName({ code, name }: { code: string; name: string | null }) {
  const credits = creditWeightForCode(code, useCreditWeights());

  return (
    <>
      {name}
      {credits !== USUAL_CREDITS && (
        <span className="whitespace-nowrap">
          {name && " · "}
          {formatCredits(credits)} credit
        </span>
      )}
    </>
  );
}

/** A course code with its name beside it. */
export function CourseLabel({ code, name }: { code: string; name: string | null }) {
  return (
    <span className="flex min-w-0 flex-1 gap-2 text-sm leading-5">
      <span className="w-20 shrink-0 font-medium tabular-nums">{code}</span>
      <span className="min-w-0 flex-1 text-muted-foreground">
        <CourseName code={code} name={name} />
      </span>
    </span>
  );
}
