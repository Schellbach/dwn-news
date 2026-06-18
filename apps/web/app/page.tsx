import { PostList } from '../components/PostList';
import { FEEDS, type Feed } from '../lib/config';

export default async function FrontPage({
  searchParams,
}: {
  searchParams: Promise<{ feed?: string }>;
}) {
  const params = await searchParams;
  const feed: Feed = FEEDS.includes(params.feed as Feed) ? (params.feed as Feed) : 'top';
  return <PostList feed={feed} />;
}
