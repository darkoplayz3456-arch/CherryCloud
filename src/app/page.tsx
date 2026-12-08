import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth";
import LoginForm from "./login/LoginForm";

// / renders the login form directly (HTTP 200) for visitors, and bounces
// authenticated admins to the dashboard.
export default async function Home() {
  const s = await getAdminSession();
  if (s) redirect("/dashboard");
  return <LoginForm />;
}
