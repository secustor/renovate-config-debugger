import { useEffect, useRef, useState } from "react";
import { HOST_TOKENS } from "@/data/host-tokens";
import type { LoadHost } from "@/lib/load-access";
import type { LoadAccessView } from "@/types/repo";

/** An unknown host's two facts: what it runs, and where its API is. */
function CustomHostRow({
  target,
  onPlatformChange,
  onEndpointChange,
}: { target: LoadHost } & Pick<LoadAccessView, "onPlatformChange" | "onEndpointChange">) {
  return (
    <div className="repo-panel-row2">
      <span>{target.host} runs</span>
      <select
        className="ctl"
        aria-label={`What ${target.host} runs`}
        value={target.platform ?? ""}
        onChange={(e) => {
          const picked = HOST_TOKENS.find(({ id }) => id === e.target.value);
          if (picked !== undefined) {
            onPlatformChange(picked.id);
          }
        }}
      >
        <option value="" disabled>
          choose…
        </option>
        {HOST_TOKENS.map(({ id, label }) => (
          <option key={id} value={id}>
            {id === "github" ? "GitHub Enterprise" : label}
          </option>
        ))}
      </select>
      <span>API address</span>
      <input
        type="text"
        className="ctl"
        aria-label="API address"
        placeholder={`https://${target.host}/api`}
        spellCheck={false}
        value={target.endpoint}
        onChange={(e) => onEndpointChange(e.target.value)}
      />
    </div>
  );
}

function TokenRow({
  target,
  hasCredential,
  token,
  onTokenChange,
}: { target: LoadHost } & Pick<LoadAccessView, "hasCredential" | "token" | "onTokenChange">) {
  const [opened, setOpened] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // The field replaces the button that was just pressed.
  useEffect(() => {
    if (opened) {
      inputRef.current?.focus();
    }
  }, [opened]);
  if (!opened && token === "") {
    return (
      <div className="repo-panel-row2">
        {hasCredential ? `Using your access to ${target.host}.` : "Private repository?"}
        <button type="button" className="digest-link" onClick={() => setOpened(true)}>
          {hasCredential ? "Use another token" : `Add a token for ${target.host}`}
        </button>
      </div>
    );
  }
  return (
    <div className="repo-panel-row2">
      <input
        ref={inputRef}
        type="password"
        className="ctl"
        aria-label={`Token for ${target.host}`}
        placeholder={`token for ${target.host}, with read access`}
        value={token}
        onChange={(e) => onTokenChange(e.target.value)}
      />
      <span>sent only to this server, stays in this browser tab</span>
    </div>
  );
}

/** What the load form asks about the server its reference is on: nothing for a
 *  public repository on a public host beyond the offer to add a token. */
export function LoadAccessRows({ access }: { access: LoadAccessView }) {
  const { target } = access;
  if (target === null) {
    return null;
  }
  return (
    <>
      {target.origin === "custom" ? (
        <CustomHostRow
          target={target}
          onPlatformChange={access.onPlatformChange}
          onEndpointChange={access.onEndpointChange}
        />
      ) : null}
      {target.platform === null ? null : (
        <TokenRow
          key={target.host}
          target={target}
          hasCredential={access.hasCredential}
          token={access.token}
          onTokenChange={access.onTokenChange}
        />
      )}
    </>
  );
}
