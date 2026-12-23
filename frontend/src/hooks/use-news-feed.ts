import { useQuery } from '@tanstack/react-query';
import { readJson } from 'utils/json-utils';

type NewsItem = {
  id: string;
  fieldData: {
    'expiry-date': string;
    'publish-date': string;
    order: number;
    'link-text': string;
    message: string;
    name: string;
    'link-url': string;
    slug: string;
    segment: string;
    'cta-button-text': string;
    'cta-button-variant': 'primary' | 'ghost';
  };
};

const fetchNews = async (segment?: 'redpanda' | 'kafka'): Promise<NewsItem[]> => {
  const url = new URL('https://redpanda-news-feed.netlify.app/news');
  if (segment) {
    url.searchParams.set('segment', segment);
  }

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error('Failed to fetch news');
  }
  return readJson<NewsItem[]>(response);
};

export const useNewsFeed = (segment?: 'redpanda' | 'kafka') => {
  return useQuery({
    queryKey: ['news', segment],
    queryFn: () => fetchNews(segment),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    refetchOnMount: false, // Don't refetch when component mounts
    refetchOnWindowFocus: false, // Don't refetch when window regains focus
    refetchOnReconnect: false, // Don't refetch when network reconnects
  });
};
