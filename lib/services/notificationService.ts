import mongoose from 'mongoose';
import Notification from '@/models/Notification';
import User from '@/models/User';
import type { NotificationCategory, NotificationPriority } from '@/lib/types/social';

const SAFE_AVATAR_MAX_CHARS = 32_000;

function sanitizeAvatarUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  return url.length <= SAFE_AVATAR_MAX_CHARS ? url : '';
}

export interface CreateNotificationParams {
  userId: string;
  recipientEmail?: string;
  recipientName?: string;
  senderId?: string;
  senderName?: string;
  senderPhotoUrl?: string;
  senderEmail?: string;
  title: string;
  message: string;
  category?: NotificationCategory;
  priority?: NotificationPriority;
  actionUrl?: string;
}

export interface NotificationLookupTarget {
  userId?: string;
  email?: string;
}

export async function createNotification(
  params: CreateNotificationParams | any,
  oldTitle?: string,
  oldMessage?: string,
  oldCategory = 'General'
) {
  try {
    // Backwards-compatibility with legacy 4-arg signature (userId, title, message, category)
    if (typeof params === 'string') {
      return await Notification.create({
        userId: params,
        title: oldTitle || 'Notification',
        message: oldMessage || '',
        category: oldCategory || 'General',
      });
    }

    const {
      userId,
      recipientEmail = '',
      recipientName = '',
      senderId = 'system',
      senderName = 'Aura System',
      senderPhotoUrl = '',
      senderEmail = '',
      title,
      message,
      category = 'message',
      priority = 'normal',
      actionUrl = '',
    } = params;

    return await Notification.create({
      userId,
      recipientEmail,
      recipientName,
      senderId,
      senderName,
      senderPhotoUrl: sanitizeAvatarUrl(senderPhotoUrl),
      senderEmail,
      title,
      message,
      category,
      priority,
      actionUrl,
    });
  } catch (error) {
    console.error('createNotification error:', error);
    return null;
  }
}

function buildTargetFilters(target: string | NotificationLookupTarget): Record<string, any>[] {
  const userId = typeof target === 'string' ? target : target.userId;
  const email = typeof target === 'string' ? undefined : target.email;

  const filters: Record<string, any>[] = [];
  if (userId && userId !== 'student-guest') {
    filters.push({ userId });
    filters.push({ recipientEmail: userId });
  }
  if (email) {
    filters.push({ recipientEmail: email });
    filters.push({ userId: email });
  }
  return filters;
}

export async function getNotificationsForUser(
  target: string | NotificationLookupTarget,
  unreadOnly = false
) {
  try {
    const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000);
    const targetFilters = buildTargetFilters(target);

    if (targetFilters.length === 0) {
      return [];
    }

    // Return only fresh (< 12 hours) and unread (unseen) notifications
    const query: any = {
      $or: [...targetFilters, { userId: 'all' }],
      createdAt: { $gte: twelveHoursAgo },
      isRead: false,
    };

    return await Notification.find(query)
      .sort({ createdAt: -1 })
      .limit(100)
      .maxTimeMS(8000)
      .lean();
  } catch (error) {
    console.error('getNotificationsForUser error:', error);
    return [];
  }
}

export async function markNotificationRead(notificationId: string) {
  try {
    // Automatically delete notification once seen / marked read
    return await Notification.findByIdAndDelete(notificationId);
  } catch (error) {
    console.error('markNotificationRead error:', error);
    return null;
  }
}

export async function markAllNotificationsRead(target: string | NotificationLookupTarget) {
  try {
    const targetFilters = buildTargetFilters(target);
    if (targetFilters.length === 0) return null;

    // Delete all user-specific notifications (never delete global 'all' announcements for other users)
    return await Notification.deleteMany({
      $or: targetFilters,
    });
  } catch (error) {
    console.error('markAllNotificationsRead error:', error);
    return null;
  }
}

export async function deleteNotification(notificationId: string) {
  try {
    return await Notification.findByIdAndDelete(notificationId);
  } catch (error) {
    console.error('deleteNotification error:', error);
    return null;
  }
}

export async function getRecipientsList(currentUserId?: string) {
  try {
    const matchStage: Record<string, any> = {};
    if (currentUserId && mongoose.isValidObjectId(currentUserId)) {
      matchStage._id = { $ne: new mongoose.Types.ObjectId(currentUserId) };
    }

    const users = await User.aggregate([
      { $match: matchStage },
      { $limit: 50 },
      {
        $project: {
          name: 1,
          photoUrl: {
            $cond: {
              if: {
                $and: [
                  { $eq: [{ $type: '$photoUrl' }, 'string'] },
                  { $lte: [{ $strLenCP: '$photoUrl' }, SAFE_AVATAR_MAX_CHARS] },
                ],
              },
              then: '$photoUrl',
              else: '',
            },
          },
          stream: 1,
          rank: 1,
          arenaRank: 1,
          level: 1,
        },
      },
    ]).option({ maxTimeMS: 8000 });

    // Map to secure short form ID and never expose real gmail addresses
    return users.map((u: any) => ({
      _id: u._id.toString(),
      name: u.name || 'Student',
      shortId: `#${u._id.toString().slice(-6).toUpperCase()}`,
      photoUrl: u.photoUrl || '',
      stream: u.stream || '',
      rank: u.rank || 'Bronze',
      arenaRank: u.arenaRank || 'Unranked',
      level: u.level || 1,
    }));
  } catch (error) {
    console.error('getRecipientsList error:', error);
    return [];
  }
}
