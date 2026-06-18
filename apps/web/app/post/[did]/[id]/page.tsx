import { CommentThread } from '../../../../components/CommentThread';

export default async function PostPage({
  params,
}: {
  params: Promise<{ did: string; id: string }>;
}) {
  const { did, id } = await params;
  return <CommentThread authorDid={decodeURIComponent(did)} recordId={id} />;
}
