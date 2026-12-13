package kr.meetly.preview;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

// Background notifications are displayed by FCM. Never show customer data on the lock screen.
public class MonthlyNotifications extends FirebaseMessagingService {
    @Override public void onMessageReceived(RemoteMessage message) {
        if (!"monthly".equals(message.getData().get("kind"))) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return;
        String channel = "monthly";
        manager.createNotificationChannel(new NotificationChannel(channel, "월간 문자", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(this, 0,
            new Intent(this, MeetlyActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE);
        manager.notify(1, new Notification.Builder(this, channel)
            .setSmallIcon(R.drawable.notebook).setContentTitle("Meetly")
            .setContentText("확인할 월간 문자가 있어요.").setContentIntent(open).setAutoCancel(true).build());
    }
}
