import Link from "next/link";
import { LoginForm } from "./login-form";
import { getSessionUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function LoginPage() {
  const me = await getSessionUser();
  if (me) redirect("/me");
  return (
    <>
      <h1>Login</h1>
      <p className="muted" style={{ maxWidth: 540 }}>
        v0 is play money only. Pick a username, get 1000 play points, start trading.
        No password, no email, no KYC. By signing up you confirm you are 18+ and agree to the
        {" "}<Link href="/legal/terms">Terms</Link> and <Link href="/legal/privacy">Privacy Policy</Link>.
      </p>
      <LoginForm />
    </>
  );
}
