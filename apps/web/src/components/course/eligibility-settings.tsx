import { homeFaculty, useEligibilityAnswers, useEligibilityStore } from "@/stores/eligibility";
import { FACULTY_LABELS } from "@/stores/term";

const faculties = { ...FACULTY_LABELS, ERIN: "U of T Mississauga", SCAR: "U of T Scarborough" };

export function EligibilitySettings({ courseCode, allowPermission }: {
  courseCode: string;
  allowPermission: boolean;
}) {
  const { faculty, historyComplete, permissions } = useEligibilityAnswers();
  const { setFaculty, setHistoryComplete, setPermission } = useEligibilityStore.getState();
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
        <label className="flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-foreground"
            checked={historyComplete}
            onChange={(event) => setHistoryComplete(event.target.checked)}
          />
          I’ve listed all my completed courses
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
          These answers stay in this browser.
          {allowPermission && " Better TTB can’t verify or grant permission."}
        </p>
      </div>
    </details>
  );
}
