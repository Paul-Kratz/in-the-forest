import { TrendsPage } from "@/components/trends/TrendsPage";
import { auth, data } from "@/server/backend";

export default async function Trends() {
  const session = await auth();

  if (!session?.user?.id) {
    return <div className="p-4">Please log in to view your trends.</div>;
  }

  const { getShootChartData } = await data();
  const chartData = await getShootChartData(session.user.id);

  return <TrendsPage chartData={chartData} />;
}
