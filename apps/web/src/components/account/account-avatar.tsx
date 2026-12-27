import * as React from "react";

import { cn } from "@/lib/utils";
import type { AccountUser } from "@/stores/account";

/** The user's picture, or the first letter of their email until one loads. */
export function AccountAvatar({
  user,
  className,
}: {
  user: AccountUser;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-foreground text-xs font-semibold text-background uppercase",
        className,
      )}
    >
      {user.email.charAt(0)}
      <Picture key={user.pictures.join(" ")} sources={user.pictures} />
    </span>
  );
}

/** Covers the letter with the first source that loads. */
function Picture({ sources }: { sources: readonly string[] }) {
  const [index, setIndex] = React.useState(0);
  const [loaded, setLoaded] = React.useState(false);
  const source = sources[index];

  if (!source) {
    return null;
  }

  return (
    <img
      src={source}
      alt=""
      // Google turns some requests away when they say which site they're from.
      referrerPolicy="no-referrer"
      draggable={false}
      onLoad={() => setLoaded(true)}
      onError={() => setIndex(index + 1)}
      className={cn(
        "absolute inset-0 size-full bg-muted object-cover",
        !loaded && "opacity-0",
      )}
    />
  );
}
