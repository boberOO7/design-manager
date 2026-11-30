import "server-only";

import { z } from "zod";
import { PATCH as markNotificationRead } from "@/app/api/notifications/[notificationId]/read/route";
import { defineDomainAction } from "./domain-tools";
import { listWorkNotifications } from "./reads/notifications";

export const markWorkNotificationRead = defineDomainAction({
  name: "mark_work_notification_read",
  title: "Mark a work notification as read",
  requestSchema: z.strictObject({ notificationId: z.uuid() }),
  endpoint: "PATCH /rest/v1/notifications",
  async prepare({ notificationId }) {
    const { items } = await listWorkNotifications({ limit: 1 }, { notificationId });
    const item = items[0];
    if (!item || item.readAt) throw new Error("Unread work notification unavailable");
    return {
      summary: "Mark a work notification as read",
      fields: [
        { label: "Notification", value: item.summary },
        ...(item.subject ? [{ label: "Subject", value: item.subject }] : []),
        { label: "Received", value: item.createdAt },
      ],
    };
  },
  async execute({ notificationId }, _actor, { origin }) {
    const response = await markNotificationRead(new Request(new URL(`/api/notifications/${notificationId}/read`, origin)), {
      params: Promise.resolve({ notificationId }),
    });
    if (!response.ok) return { status: response.status >= 500 ? "uncertain" : "failed" };
    return { status: "completed", result: { notificationId, read: true } };
  },
});
