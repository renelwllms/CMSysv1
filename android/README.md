# BrewPoint for Android

The Android app opens the live BrewPoint staff sign-in in a Trusted Web Activity. Use an up-to-date Chrome on café devices for full-screen launch. Staff use their existing accounts and authenticator. A connected tablet can take POS orders or run the Kitchen Display. Physical table QR codes still open the guest ordering site.

## Install on a café tablet

Download [BrewPoint-v1.0.0.apk](release/BrewPoint-v1.0.0.apk) from the server, transfer it to the tablet, and open it in Android Files. Follow the device prompt to allow APK installation from that source. The package ID is `nz.co.edgepoint.brewpoint`.

If the café already uses Chrome's **Install app** option, the installed web app is also available. Use one launcher icon per station to avoid opening duplicate sessions.

## Build an update

Install JDK 17 and Android SDK Platform 36 with Build-Tools 36.0.0. Use the existing BrewPoint release keystore and keep it and its password file private. Each update uses the same package ID and signing key and a higher version code.

```bash
export ANDROID_SDK_ROOT="/path/to/android-sdk"
export BREWPOINT_ANDROID_KEYSTORE="/secure/path/release.p12"
export BREWPOINT_ANDROID_PASSWORD_FILE="/secure/path/password"
BREWPOINT_ANDROID_VERSION_CODE=2 BREWPOINT_ANDROID_VERSION_NAME=1.0.1 ./android/build-apk.sh
```

The build prints the signing certificate fingerprint and verifies the APK. `frontend/public/.well-known/assetlinks.json` must list the app's release certificate fingerprint. After deployment, confirm the live endpoint returns that fingerprint at `https://cms.edgepoint.co.nz/.well-known/assetlinks.json`.

## Café acceptance check

On an Android tablet, install the APK and open **BrewPoint** from the launcher. Confirm the staff sign-in screen opens full-screen. Exercise 2FA and a walk-in sale. On a paired Kitchen Display, interrupt Wi-Fi and confirm orders refresh after it reconnects. Scan a table code on a guest phone and confirm it opens that table's order screen.
