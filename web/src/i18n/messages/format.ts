import { defineMessages } from '../define';

export const t = defineMessages({
  en: {
    justNow: 'just now',
    minutesAgo: ({ n }) => (n === 1 ? '1 minute ago' : `${n} minutes ago`),
    hoursAgo: ({ n }) => (n === 1 ? '1 hour ago' : `${n} hours ago`),
    yesterdayAt: 'yesterday {time}',
  },
  zh: {
    justNow: '刚刚',
    minutesAgo: '{n} 分钟前',
    hoursAgo: '{n} 小时前',
    yesterdayAt: '昨天 {time}',
  },
  ja: {
    justNow: 'たった今',
    minutesAgo: '{n} 分前',
    hoursAgo: '{n} 時間前',
    yesterdayAt: '昨日 {time}',
  },
});
