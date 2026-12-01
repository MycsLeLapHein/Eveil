import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val eveilVersionCode = (project.findProperty("eveilVersionCode") as String?)?.toIntOrNull() ?: 1
val eveilVersionName = (project.findProperty("eveilVersionName") as String?)?.takeIf { it.isNotBlank() } ?: "1.0.0"
val eveilGithubRepo = (project.findProperty("eveilGithubRepo") as String?)?.trim() ?: ""

val decodedDebugKeystore = layout.buildDirectory.file("signing/eveil-debug.keystore").get().asFile
val base64KeystoreFile = file("debug-keystore.b64")
if (base64KeystoreFile.exists()) {
    decodedDebugKeystore.parentFile.mkdirs()
    val decodedBytes = Base64.getMimeDecoder().decode(base64KeystoreFile.readText())
    decodedDebugKeystore.writeBytes(decodedBytes)
}

android {
    namespace = "com.eveil.alarm"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.eveil.alarm"
        minSdk = 26
        targetSdk = 34
        versionCode = eveilVersionCode
        versionName = eveilVersionName

        buildConfigField("String", "GITHUB_REPO", "\"${eveilGithubRepo.replace("\"", "")}\"")
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        getByName("debug") {
            if (decodedDebugKeystore.exists()) {
                storeFile = decodedDebugKeystore
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.getByName("debug")
        }
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.11.0")
}
