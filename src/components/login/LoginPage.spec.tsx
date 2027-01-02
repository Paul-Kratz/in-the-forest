import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { signIn } from "next-auth/react";
import { DEFAULT_SCRIPT_ID, SCRIPT_URL } from "@marsidev/react-turnstile";
import { LoginPage } from "./LoginPage";
import { CheckEmail } from "./CheckEmail";
import * as runtimeConfig from "@/lib/runtimeConfig";

const mockReplace = jest.fn();
const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
}));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
const mockAuthReady = jest.fn();
const mockGoogleLogin = jest.fn();
jest.mock("@/lib/firebaseLogin", () => ({
  auth: { authStateReady: () => mockAuthReady() },
  googleLogin: (...args: unknown[]) => mockGoogleLogin(...args),
}));
jest.mock("@/fonts/oswald", () => ({ oswald: { className: "oswald" } }));

const mockSignIn = jest.mocked(signIn);
type RenderTurnstile = NonNullable<Window["turnstile"]>["render"];
const mockTurnstileRender = jest.fn<ReturnType<RenderTurnstile>, Parameters<RenderTurnstile>>();
const mockTurnstileReset = jest.fn();
const mockTurnstileRemove = jest.fn();

function typeEmail(value = "archer@example.com") {
  fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value } });
}

function submitEmail(value = "archer@example.com") {
  typeEmail(value);
  fireEvent.submit(screen.getByRole("form", { name: "Email sign-in" }));
}

async function loadTurnstile() {
  await waitFor(() => expect(mockTurnstileRender).toHaveBeenCalledTimes(1));
  return mockTurnstileRender.mock.lastCall![1]!;
}

async function solveTurnstile(token = "challenge-token") {
  const widget = await loadTurnstile();
  act(() => widget.callback!(token));
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.replaceProperty(process, "env", {
    ...process.env,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: "configured-site-key",
  });
  mockTurnstileRender.mockReturnValue("widget-id");
  Object.assign(window, {
    turnstile: {
      render: mockTurnstileRender,
      reset: mockTurnstileReset,
      remove: mockTurnstileRemove,
    },
  });
});

afterEach(() => {
  document.getElementById(DEFAULT_SCRIPT_ID)?.remove();
  delete window.turnstile;
  jest.restoreAllMocks();
});

it("shares one challenge and blocks both methods until verification succeeds", async () => {
  const { unmount } = render(<LoginPage />);
  const google = screen.getByRole("button", { name: "Continue with Google" });
  const email = screen.getByRole("button", { name: "Email sign-in link" });
  submitEmail();
  expect(google).toBeDisabled();
  expect(email).toBeDisabled();
  expect(mockSignIn).not.toHaveBeenCalled();

  const widget = await loadTurnstile();
  expect(document.getElementById(DEFAULT_SCRIPT_ID)).toHaveAttribute("src", expect.stringContaining(SCRIPT_URL));
  expect(mockTurnstileRender).toHaveBeenCalledTimes(1);
  expect(widget).toEqual(expect.objectContaining({
    sitekey: "configured-site-key",
    action: "login",
    size: "flexible",
    "response-field": false,
  }));
  await solveTurnstile();
  expect(google).toBeEnabled();
  expect(email).toBeEnabled();

  act(() => widget["expired-callback"]!("challenge-token"));
  expect(google).toBeDisabled();
  expect(email).toBeDisabled();
  await solveTurnstile("refreshed-token");
  expect(google).toBeEnabled();
  expect(email).toBeEnabled();

  unmount();
  expect(mockTurnstileRemove).toHaveBeenCalledWith("widget-id");
});

it("provides a reload action if the verification script fails to load", () => {
  delete window.turnstile;
  render(<LoginPage />);
  fireEvent.error(document.getElementById(DEFAULT_SCRIPT_ID)!);
  expect(screen.getByRole("alert")).toHaveTextContent("Security verification couldn’t load");
  expect(screen.getByRole("button", { name: "Reload and try again" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  expect(mockTurnstileRender).not.toHaveBeenCalled();
});

it.each(["before", "after"])("offers a reload when revisiting login %s the shared script fails", (timing) => {
  jest.useFakeTimers();
  try {
    delete window.turnstile;
    const first = render(<LoginPage />);
    const script = document.getElementById(DEFAULT_SCRIPT_ID)!;
    first.unmount();
    if (timing === "after") fireEvent.error(script);
    render(<LoginPage />);
    if (timing === "before") fireEvent.error(script);
    act(() => jest.advanceTimersByTime(10_000));
    expect(screen.getByRole("button", { name: "Reload and try again" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  } finally {
    jest.useRealTimers();
  }
});

it("offers a reload if the widget cannot render", async () => {
  mockTurnstileRender.mockImplementationOnce(() => { throw new Error("Invalid widget configuration"); });
  render(<LoginPage />);
  expect(await screen.findByRole("button", { name: "Reload and try again" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
});

it("reuses the script and mounts a fresh challenge when revisiting login", async () => {
  const first = render(<LoginPage />);
  await solveTurnstile();
  const script = document.getElementById(DEFAULT_SCRIPT_ID);
  first.unmount();
  mockTurnstileRender.mockClear();
  render(<LoginPage />);
  await loadTurnstile();
  expect(document.getElementById(DEFAULT_SCRIPT_ID)).toBe(script);
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
});

it("keeps a solved challenge while the email address changes", async () => {
  render(<LoginPage />);
  await solveTurnstile();
  typeEmail();
  typeEmail("another@example.com");
  expect(screen.getByRole("button", { name: "Email sign-in link" })).toBeEnabled();
  expect(mockTurnstileRender).toHaveBeenCalledTimes(1);
  expect(mockTurnstileReset).not.toHaveBeenCalled();
});

it("uses the same load error for a missing site key without loading the widget", () => {
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  render(<LoginPage />);
  submitEmail();
  expect(screen.getByRole("alert")).toHaveTextContent("Security verification couldn’t load");
  expect(screen.getByRole("button", { name: "Reload and try again" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Email sign-in link" })).toBeDisabled();
  expect(document.getElementById(DEFAULT_SCRIPT_ID)).toBeNull();
  expect(mockSignIn).not.toHaveBeenCalled();
});

it("retries a failed challenge in place", async () => {
  render(<LoginPage />);
  const widget = await loadTurnstile();
  act(() => widget["error-callback"]!("300010"));
  expect(screen.getByRole("alert")).toHaveTextContent("Security verification failed");
  fireEvent.click(screen.getByRole("button", { name: "Retry verification" }));
  expect(mockTurnstileReset).toHaveBeenCalledWith("widget-id");
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  await solveTurnstile();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeEnabled();
});

it("prepares Firebase before enabling Google and opens it directly on the tap", async () => {
  jest.replaceProperty(runtimeConfig, "firebaseEnabled", true);
  let ready!: () => void;
  mockAuthReady.mockReturnValue(new Promise<void>(resolve => { ready = resolve; }));
  mockGoogleLogin.mockResolvedValue(undefined);
  render(<LoginPage callbackUrl="/history" />);
  await solveTurnstile();
  const google = screen.getByRole("button", { name: "Continue with Google" });
  expect(google).toBeDisabled();
  typeEmail();
  expect(screen.getByRole("button", { name: "Email sign-in link" })).toBeEnabled();
  await act(async () => ready());
  expect(google).toBeEnabled();
  fireEvent.click(google);
  expect(mockGoogleLogin).toHaveBeenCalledWith("/history", "challenge-token");
});

it("hands Google the original same-origin destination and prevents duplicate submits", async () => {
  mockSignIn.mockImplementation(() => new Promise(() => {}));
  render(<LoginPage callbackUrl="http://localhost/history?year=2026" />);
  await solveTurnstile();
  fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
  await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith("google", {
    redirect: false, redirectTo: "/history?year=2026", turnstileToken: "challenge-token",
  }));
  expect(screen.getByRole("button", { name: "Opening Google…" })).toBeDisabled();
  expect(screen.getByRole("textbox")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Email sign-in link" })).toBeDisabled();
});

it("opens the Google URL returned by Auth.js after verification", async () => {
  const url = "https://accounts.google.com/o/oauth2/v2/auth?state=state";
  mockSignIn.mockResolvedValue({ ok: true, status: 200, error: undefined, code: undefined, url });
  render(<LoginPage />);
  await solveTurnstile();
  fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith(url));
});

it.each(["Google", "email"])("shows a verification rejection inline for %s sign-in", async (method) => {
  mockSignIn.mockResolvedValue({ ok: false, status: 403, error: "Turnstile", code: undefined, url: null });
  render(<LoginPage />);
  await solveTurnstile();
  if (method === "Google") fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
  else submitEmail();
  expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t verify your browser");
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Email sign-in link" })).toBeDisabled();
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
  expect(mockTurnstileReset).toHaveBeenCalledWith("widget-id");
});

it("keeps the email sending state named and prevents duplicate submissions", async () => {
  mockSignIn.mockImplementation(() => new Promise(() => {}));
  render(<LoginPage />);
  await solveTurnstile();
  submitEmail();
  expect(await screen.findByRole("button", { name: "Sending link…" })).toBeDisabled();
  submitEmail();
  expect(mockSignIn).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("textbox")).toBeDisabled();
});

it("sends a trimmed email through Auth.js and opens the confirmation with the callback", async () => {
  mockSignIn.mockResolvedValue({ ok: true, status: 200, error: undefined, code: undefined, url: "/login/check-email" });
  render(<LoginPage callbackUrl="/history" />);
  await solveTurnstile();
  submitEmail("  archer@example.com  ");
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/login/check-email?callbackUrl=%2Fhistory"));
  expect(mockSignIn).toHaveBeenCalledWith("resend", {
    email: "archer@example.com", redirect: false, redirectTo: "/history",
    turnstileToken: "challenge-token",
  });
});

it("blocks blank and invalid emails before contacting the provider", async () => {
  render(<LoginPage />);
  await solveTurnstile();
  expect(screen.getByRole("button", { name: "Email sign-in link" })).toBeDisabled();
  submitEmail("not-an-email");
  expect(mockSignIn).not.toHaveBeenCalled();
});

it("shows a send error, retains the email and lets the user retry", async () => {
  mockSignIn.mockResolvedValueOnce({ ok: true, status: 200, error: "EmailSignIn", code: undefined, url: null });
  render(<LoginPage />);
  await solveTurnstile();
  submitEmail();
  expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t send");
  expect(mockReplace).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox")).toHaveValue("archer@example.com");
  expect(mockTurnstileReset).toHaveBeenCalledWith("widget-id");
  expect(screen.getByRole("button", { name: "Email sign-in link" })).toBeDisabled();
  mockSignIn.mockResolvedValueOnce({ ok: true, status: 200, error: undefined, code: undefined, url: "/login/check-email" });
  await solveTurnstile("new-token");
  fireEvent.submit(screen.getByRole("form", { name: "Email sign-in" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalled());
  expect(mockSignIn).toHaveBeenLastCalledWith("resend", expect.objectContaining({ turnstileToken: "new-token" }));
});

it("asks users to wait when the email provider denies a rate-limited request", async () => {
  mockSignIn.mockResolvedValue({ ok: true, status: 200, error: "AccessDenied", code: undefined, url: null });
  render(<LoginPage />);
  await solveTurnstile();
  submitEmail();
  expect(await screen.findByRole("alert")).toHaveTextContent("Wait a few minutes before trying again");
  expect(mockReplace).not.toHaveBeenCalled();
  expect(mockTurnstileReset).toHaveBeenCalledWith("widget-id");
});

it("recovers from network failure and discards external return URLs", async () => {
  mockSignIn.mockRejectedValue(new Error("offline"));
  render(<LoginPage callbackUrl="https://untrusted.example/history" />);
  await solveTurnstile();
  fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("check your connection");
  expect(mockSignIn).toHaveBeenCalledWith("google", {
    redirect: false, redirectTo: "/", turnstileToken: "challenge-token",
  });
  expect(mockTurnstileReset).toHaveBeenCalledWith("widget-id");
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  await solveTurnstile();
  expect(screen.getByRole("button", { name: "Continue with Google" })).toBeEnabled();
});

it("explains an expired link and clears the message when a new attempt starts", async () => {
  render(<LoginPage error="Verification" />);
  await loadTurnstile();
  expect(screen.getByRole("alert")).toHaveTextContent("expired or has already been used");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "archer@example.com" } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps the confirmation back link local and preserves its callback", () => {
  render(<CheckEmail callbackUrl="/shoot/123/1" />);
  expect(screen.getByRole("heading", { name: "Check your email" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login?callbackUrl=%2Fshoot%2F123%2F1");
  expect(mockSignIn).not.toHaveBeenCalled();
});
