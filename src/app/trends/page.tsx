import { TrendsPage } from "@/components/pages/TrendsPage";
import { getShootChartData } from "@/functions/getShootChartData";
import { auth } from "@/lib/auth";

export default async function Trends() {
  const session = await auth();

  if (!session?.user?.id) {
    return <div className="p-4">Please log in to view your trends.</div>;
  }

  const chartData = await getShootChartData(session.user.id);

  return <TrendsPage chartData={chartData} />;
}
