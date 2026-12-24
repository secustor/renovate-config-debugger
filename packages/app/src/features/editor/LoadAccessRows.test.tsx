import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { LoadAccessRows } from "./LoadAccessRows";

test("asking for the token field puts the cursor in it", () => {
  render(
    <LoadAccessRows
      access={{
        target: {
          origin: "known",
          host: "github.com",
          platform: "github",
          endpoint: "https://api.github.com",
        },
        hasCredential: false,
        token: "",
        onTokenChange: () => {},
        onPlatformChange: () => {},
        onEndpointChange: () => {},
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Add a token for github.com" }));
  expect(document.activeElement).toBe(screen.getByLabelText("Token for github.com"));
});
