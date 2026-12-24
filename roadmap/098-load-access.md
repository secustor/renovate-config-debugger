# 098 — Access in the load form

- Milestone: M21 · Status: done

## The ask

Loading a private repository from a self-hosted server took three places: the
"Repository host" fields and the credentials list, both under Advanced, and the
load form.

## Ruling

The load form asks for what the pasted address needs, and nothing else.

- **Unknown server**: its type (guessed from the name where possible) and API
  address appear under the address.
- **Token**: "Add a token for ⟨host⟩" stores the token when the load is
  submitted — in the platform's own row for a public host, otherwise as a rule
  for that one host.

The form does not load a global config. Bots keep theirs in too many places (a
mounted file, a CI variable, `config.js`) for a repository and file name to be
the common case, so it is pasted into its tab (097).

## Credentials

Pasting an address is not an agreement to send tokens there. A gitlab.com token
would otherwise reach any server a pasted link names, because the engine falls
back to the platform's token when no rule matches.

`guardAfterLoad` (`lib/load-access.ts`) therefore installs the existing
untrusted-host guard for a server the user has given no token for. Such a server
gets the reminder beside Run; one that a link brought in gets the banner.
No server loaded this way is remembered across a reload: its token and the guard
end with the tab, and a remembered address would then receive a public host's
sign-in. "Repository host" under Advanced still sets one permanently.
