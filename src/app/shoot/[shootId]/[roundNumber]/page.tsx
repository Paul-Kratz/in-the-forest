import { ShootPage } from "@/components/pages/ShootPage";
import { auth } from "@/lib/auth";
import { IUser } from "@/models";

type ShootSessionProps = {
  params: Promise<{
    shootId: string;
    roundNumber: string;
  }>;
};

export default async function ShootSession({ params }: ShootSessionProps) {
  const { shootId, roundNumber } = await params;
  const roundNum = Number(roundNumber);

  // ShootPage redirects invalid stations once it knows the shoot's actual length.
  const currentStation = /^[1-9]\d*$/.test(roundNumber) && Number.isSafeInteger(roundNum)
    ? roundNum
    : 0;

  const authData = await auth();

  return (
    <ShootPage
      currentStation={currentStation}
      currentUser={authData?.user as IUser}
      sessionExpires={authData?.expires}
      shootId={shootId}
    />
  );
}
