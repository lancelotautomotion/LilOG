import { notFound } from "next/navigation";
import { AdminLogin } from "@/components/admin/admin-login";
import { TasksView } from "@/components/admin/tasks-view";
import { adminPageContext } from "@/lib/auth/admin-access";
import { consoleDates } from "@/lib/dashboard/range-query";

/* Accès revérifié ici, quel que soit le chemin de la requête : pas de
   session → connexion Google ; session non autorisée → 404. */
export default async function Page() {
  const { state, email } = await adminPageContext();
  if (state === "anonymous") return <AdminLogin callbackUrl="/admin/taches" />;
  if (state !== "admin") notFound();
  return <TasksView email={email} today={consoleDates().today} />;
}
