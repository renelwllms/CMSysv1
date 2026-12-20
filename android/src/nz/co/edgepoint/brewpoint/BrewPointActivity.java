package nz.co.edgepoint.brewpoint;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;

import java.util.Collections;

public final class BrewPointActivity extends Activity {
    private static final Uri SIGN_IN = Uri.parse("https://cms.edgepoint.co.nz/login");

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable browserFallback = new Runnable() {
        @Override
        public void run() {
            openBrowser();
        }
    };
    private boolean bound;
    private boolean launched;

    private final CustomTabsServiceConnection connection = new CustomTabsServiceConnection() {
        @Override
        public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
            if (launched || isFinishing()) return;
            CustomTabsSession session = client.newSession(null);
            if (session == null) {
                openBrowser();
                return;
            }
            try {
                new TrustedWebActivityIntentBuilder(SIGN_IN).build(session)
                    .launchTrustedWebActivity(BrewPointActivity.this);
                completeLaunch();
            } catch (ActivityNotFoundException | SecurityException error) {
                openBrowser();
            }
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            openBrowser();
        }
    };

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        String provider = CustomTabsClient.getPackageName(this, Collections.singletonList("com.android.chrome"), true);
        if (provider == null) provider = CustomTabsClient.getPackageName(this, null);
        if (provider != null) {
            try {
                bound = CustomTabsClient.bindCustomTabsService(this, provider, connection);
            } catch (SecurityException error) {
                bound = false;
            }
        }
        if (bound) handler.postDelayed(browserFallback, 1800);
        else openBrowser();
    }

    private void openBrowser() {
        if (launched || isFinishing()) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, SIGN_IN).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException | SecurityException error) {
            Toast.makeText(this, "Install Chrome or another web browser to open BrewPoint.", Toast.LENGTH_LONG).show();
        }
        completeLaunch();
    }

    private void completeLaunch() {
        launched = true;
        handler.removeCallbacks(browserFallback);
        finish();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(browserFallback);
        if (bound) unbindService(connection);
        super.onDestroy();
    }
}
