import * as React from "react";

import { homeFaculty, useEligibilityAnswers, useEligibilityStore } from "@/stores/eligibility";
import { useAccountStore } from "@/stores/account";
import { FACULTY_LABELS } from "@/stores/term";

const faculties = { ...FACULTY_LABELS, ERIN: "U of T Mississauga", SCAR: "U of T Scarborough" };

export function EligibilitySettings({ courseCode, allowPermission }: {
  courseCode: string;
  allowPermission: boolean;
}) {
  const { faculty, cumulativeGpa, historyComplete, permissions } = useEligibilityAnswers();
  const { setFaculty, setCumulativeGpa, setHistoryComplete, setPermission } = useEligibilityStore.getState();
  // The store drops a GPA outside 0 to 4, so keep the text to show what's wrong.
  // Like the saved answers, it belongs to one account.
  const owner = useAccountStore((state) => state.user?.id ?? null);
  const [rejected, setRejected] = React.useState({ owner, text: "" });
  const rejectedGpa = rejected.owner === owner ? rejected.text : "";
  const gpaInvalid = cumulativeGpa === undefined && rejectedGpa !== "";
  const gpaHintId = React.useId();
  const code = courseCode.trim().toUpperCase();
  const reported = allowPermission && permissions.includes(code);

  return (
    <details className="ph-no-capture ph-mask rounded-md border px-3 text-sm">
      <summary className="cursor-pointer py-3 font-medium focus-visible:outline-ring">
        Requirement check settings
        {reported && (
          <span className="block text-xs font-normal text-muted-foreground">
            Permission self-reported for {code}
          </span>
        )}
      </summary>
      <div className="grid gap-1 pb-3">
        <label className="grid gap-1.5">
          My home faculty
          <select
            className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base focus-visible:outline-2 focus-visible:outline-ring sm:text-sm"
            value={faculty ?? ""}
            onChange={(event) => setFaculty(homeFaculty(event.target.value))}
          >
            <option value="">Unsure</option>
            {Object.entries(faculties).map(([value, name]) => (
              <option key={value} value={value}>{name}</option>
            ))}
          </select>
        </label>
        <label className="mt-2 grid gap-1.5">
          Cumulative GPA (optional)
          <input
            type="number"
            inputMode="decimal"
            min={0}
            max={4}
            step="any"
            className="h-11 w-full rounded-md border border-input bg-background px-2 text-base focus-visible:outline-2 focus-visible:outline-ring aria-invalid:border-destructive sm:text-sm"
            placeholder="Unknown"
            aria-invalid={gpaInvalid}
            aria-describedby={gpaHintId}
            value={cumulativeGpa ?? rejectedGpa}
            onChange={({ currentTarget: { value, valueAsNumber } }) => {
              setCumulativeGpa(valueAsNumber);
              setRejected({ owner, text: valueAsNumber < 0 || valueAsNumber > 4 ? value : "" });
            }}
          />
        </label>
        <p
          id={gpaHintId}
          aria-live="polite"
          className={gpaInvalid ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
        >
          {gpaInvalid ? "Enter a GPA from 0 to 4.0. This one isn’t being used." : "0 to 4.0"}
        </p>
        <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-foreground"
            checked={historyComplete}
            onChange={(event) => setHistoryComplete(event.target.checked)}
          />
          <span>
            I’ve listed all my completed courses
            <span className="block text-xs text-muted-foreground">
              Checks will treat any other course as not taken.
            </span>
          </span>
        </label>
        {allowPermission && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-foreground"
              checked={reported}
              onChange={(event) => setPermission(code, event.target.checked)}
            />
            I’ve received the required permission for {code}
          </label>
        )}
        <p className="text-xs leading-5 text-muted-foreground">
          Saved only in this browser.
          {allowPermission && " Better TTB can’t verify or grant permission."}
        </p>
      </div>
    </details>
  );
}
