import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { AuthProvider } from "@/lib/auth-context";
import { seoDefaults, organizationStructuredData, websiteStructuredData } from "@/lib/seo";
import { ReferralCapture } from "@/components/referral/referral-capture";
import { getTheme, getThemeCookie } from "@/lib/theme.server";
import { ThemeProvider } from "@/components/theme-provider";

export type RootRouteContext = {
  queryClient: QueryClient;
  theme: string;
};

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    console.error(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<RootRouteContext>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: seoDefaults.defaultTitle },
      {
        name: "description",
        content: seoDefaults.defaultDescription,
      },
      { name: "author", content: seoDefaults.siteName },
      { name: "robots", content: "index, follow" },
      { name: "theme-color", content: "#0B1220" },
      { rel: "canonical", href: seoDefaults.siteUrl },
      { property: "og:title", content: seoDefaults.defaultTitle },
      {
        property: "og:description",
        content: seoDefaults.defaultDescription,
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: seoDefaults.siteUrl },
      { property: "og:image", content: `${seoDefaults.siteUrl}${seoDefaults.defaultImage}` },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:site_name", content: seoDefaults.siteName },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: seoDefaults.twitterHandle },
      { name: "twitter:title", content: seoDefaults.defaultTitle },
      { name: "twitter:description", content: seoDefaults.defaultDescription },
      { name: "twitter:image", content: `${seoDefaults.siteUrl}${seoDefaults.defaultImage}` },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "icon", href: "/favicon-32x32.png", type: "image/png", sizes: "32x32" },
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify([organizationStructuredData, websiteStructuredData]),
      },
      {
        dangerouslySetInnerHTML: `(() => { try { var cookies = document.cookie.split('; '); var theme = 'dark'; for (var i = 0; i < cookies.length; i++) { if (cookies[i].indexOf('theme=') === 0) { try { theme = decodeURIComponent(cookies[i].slice(6)); } catch (e) { theme = cookies[i].slice(6); } break; } } if (theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)) { document.documentElement.classList.add('dark'); } } catch (e) {} })();`,
      },
    ],
  }),
  beforeLoad: async () => {
    // On the server read the cookie via the server function. In the browser read
    // document.cookie directly: calling a server function here added a network
    // round trip to every client-side navigation just to read a cookie.
    const theme = typeof window === "undefined" ? await getTheme() : getThemeCookie();
    return { theme };
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  const { theme } = Route.useRouteContext();
  const isDark = theme === "dark" || (theme === "system" && typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);

  return (
    <html lang="en" className={isDark ? "dark" : undefined} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient, theme } = Route.useRouteContext();
  const router = useRouter();

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      void router.invalidate();
      if (event !== "SIGNED_OUT") void queryClient.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, [router, queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider initialTheme={(theme as "light" | "dark" | "system") || "dark"}>
          {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
          <Outlet />
          <ReferralCapture />
          <Toaster />
        </ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
