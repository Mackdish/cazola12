import { describe, expect, it } from "vitest";

import { brandEmail, isFullHtmlDocument, previewText } from "../email-layout";

describe("brandEmail", () => {
  const body = "<h1>Your wallet has been topped up</h1><p>Amount credited: 2,000 KES</p>";

  it("wraps the message in the TradeMall frame with the logo and footer", () => {
    const html = brandEmail({ bodyHtml: body });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("https://trademall.co.ke/brand/email-logo.png");
    expect(html).toContain(body);
    expect(html).toContain("support@trademall.co.ke");
    expect(html).toContain("You're receiving this because you have a TradeMall account.");
    expect(html).not.toContain("Unsubscribe");
  });

  it("adds the unsubscribe link for marketing emails", () => {
    const html = brandEmail({
      bodyHtml: body,
      unsubscribeUrl: "https://trademall.co.ke/u?t=a&b=1",
    });
    expect(html).toContain('href="https://trademall.co.ke/u?t=a&amp;b=1"');
    expect(html).toContain("Unsubscribe");
  });

  it("uses the start of the message as the hidden inbox preview", () => {
    expect(previewText(body)).toBe("Your wallet has been topped up Amount credited: 2,000 KES");
    expect(brandEmail({ bodyHtml: body })).toContain(
      ">Your wallet has been topped up Amount credited",
    );
    expect(previewText("<p>" + "word ".repeat(60) + "</p>").length).toBeLessThanOrEqual(110);
  });

  it("escapes a preheader so it can't inject markup", () => {
    expect(brandEmail({ bodyHtml: body, preheader: '<img src=x onerror="1">' })).not.toContain(
      '<img src=x onerror="1">',
    );
  });

  it("sends a complete designed document as it is", () => {
    const doc = "<!DOCTYPE html><html><body><p>Designed campaign</p></body></html>";
    expect(isFullHtmlDocument(doc)).toBe(true);
    expect(brandEmail({ bodyHtml: doc })).toBe(doc);
  });
});
