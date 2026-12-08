import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth";
import LoginForm from "./LoginForm";

export default async function LoginPage() {
  const s = await getAdminSession();
  if (s) redirect("/dashboard");
  return <LoginForm />;
}
