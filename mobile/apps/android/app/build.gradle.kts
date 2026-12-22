import com.android.build.gradle.internal.tasks.factory.dependsOn

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * Device configuration is compiled in as JSON and injected into the WebView before the bundle
 * runs (see MainActivity). Endpoints only — credentials live server-side (I-12).
 */
val agentConfigJson: String = providers
    .environmentVariable("LAP_AGENT_CONFIG")
    .getOrElse(
        """{"AGENT_API_URL":"https://agent-api.example.com","ELECTRIC_URL":"https://electric.example.com","DATABASE_URL":"postgres://server/agent","LLM_RUNTIME":"llama.cpp","EMBEDDING_MODEL":"hashing-384-v1","EMBEDDING_DIM":"384","CONTEXT_TOKEN_BUDGET":"1800","LOG_LEVEL":"warn"}""",
    )

android {
    namespace = "com.lap.agent"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.lap.agent"
        minSdk = 26                 // WebViewAssetLoader + modern WebView storage
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "AGENT_CONFIG_JSON", "\"\"\"$agentConfigJson\"\"\"")
        ndk {
            // The 2 GB target is ARM64 (Part II, primary device target).
            abiFilters += listOf("arm64-v8a")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    // The device app is the built web bundle; it ships as assets so the app cold-starts offline.
    sourceSets["main"].assets.srcDirs("src/main/assets")
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    testImplementation("junit:junit:4.13.2")
}

/**
 * `pnpm --filter @lap/web build` produces apps/web/dist; the APK embeds it at assets/www.
 * Wiring it into preBuild means the APK can never ship a stale bundle.
 */
val syncWebBundle = tasks.register<Copy>("syncWebBundle") {
    description = "Copies the built device app into the APK assets."
    group = "build"
    from(rootProject.file("../web/dist"))
    into(layout.projectDirectory.dir("src/main/assets/www"))
}

tasks.named("preBuild").dependsOn(syncWebBundle)
