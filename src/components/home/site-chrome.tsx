import Link from "next/link";
import { BrandLogo } from "@/components/brand-logo";
import { buttonVariants } from "@/components/ui/button";
import { PRODUCT_NAME } from "@/lib/branding";

// Header and footer of the public site: the home page (src/app/home) and
// /pricing. On the bare root domain "/" shows the home page (the proxy in
// src/auth.ts); without workspace addresses (no ROOT_DOMAIN) "/" is the app,
// so links go to /home instead.

export function homeHref() {
  return process.env.ROOT_DOMAIN ? "/" : "/home";
}

export function getStartedHref(plan?: string) {
  return `${homeHref()}${plan ? `?plan=${encodeURIComponent(plan)}` : ""}#get-started`;
}

export function SiteHeader() {
  const home = homeHref();
  return (
    <header className="sticky top-0 z-30 border-b border-transparent bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <Link href={home} aria-label={`${PRODUCT_NAME} home`} className="shrink-0">
          <BrandLogo className="h-7 sm:h-8" />
        </Link>
        <nav className="flex items-center gap-1 sm:gap-2" aria-label="Main">
          <span className="hidden sm:contents">
            <Link href={`${home}#features`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              Features
            </Link>
            <Link href="/pricing" className={buttonVariants({ variant: "ghost", size: "sm" })}>
              Pricing
            </Link>
          </span>
          <Link href="/find-workspace" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Sign in
          </Link>
          <Link href={getStartedHref()} className={buttonVariants({ size: "sm", className: "px-3" })}>
            Start free trial
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const home = homeHref();
  const columns = [
    {
      title: "Product",
      links: [
        { href: `${home}#features`, label: "Features" },
        { href: `${home}#workspaces`, label: "Client workspaces" },
        { href: `${home}#security`, label: "Security" },
        { href: "/pricing", label: "Pricing" },
      ],
    },
    {
      title: "Get going",
      links: [
        { href: getStartedHref(), label: "Start a free trial" },
        { href: "/find-workspace", label: "Sign in to your workspace" },
      ],
    },
    {
      title: "Legal",
      links: [
        { href: "/legal/terms", label: "Terms" },
        { href: "/legal/privacy", label: "Privacy" },
        { href: "/legal/baa", label: "Business associate agreement" },
        { href: "/legal/subprocessors", label: "Subprocessors" },
      ],
    },
  ];
  return (
    <footer className="border-t bg-card">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="space-y-3">
          <BrandLogo className="h-7" />
          <p className="max-w-xs text-sm text-muted-foreground">
            One place to run a care agency: clients, licensing, caregivers, time, billing and the people you work for.
          </p>
        </div>
        {columns.map((c) => (
          <nav key={c.title} aria-label={c.title} className="space-y-3 text-sm">
            <p className="font-medium">{c.title}</p>
            <ul className="space-y-2 text-muted-foreground">
              {c.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="hover:text-foreground hover:underline">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t">
        <p className="mx-auto max-w-6xl px-4 py-5 text-sm text-muted-foreground sm:px-6">© {new Date().getFullYear()} {PRODUCT_NAME}. All rights reserved.</p>
      </div>
    </footer>
  );
}
