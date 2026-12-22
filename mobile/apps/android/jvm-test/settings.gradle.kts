/*
 * Deliberately a separate, self-contained build.
 *
 * The APK build (`apps/android`) needs the Android Gradle Plugin, which is published only on
 * Google's Maven. This one needs nothing but Maven Central, which is why it can run here at all.
 */
pluginManagement {
    repositories {
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories { mavenCentral() }
}

rootProject.name = "lap-android-jvm-test"
