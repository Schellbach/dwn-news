import { ProfileView } from '../../../components/ProfileView';

export default async function ProfilePage({
  params,
}: {
  params: Promise<{ did: string }>;
}) {
  const { did } = await params;
  return <ProfileView did={decodeURIComponent(did)} />;
}
