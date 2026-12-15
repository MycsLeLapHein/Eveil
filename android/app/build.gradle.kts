plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val eveilVersionCode = (project.findProperty("eveilVersionCode") as String?)?.toIntOrNull() ?: 1
val eveilVersionName = (project.findProperty("eveilVersionName") as String?)?.takeIf { it.isNotBlank() } ?: "1.0.0"
val eveilGithubRepo = (project.findProperty("eveilGithubRepo") as String?)?.trim() ?: ""

// Clé de signature : fournie uniquement par l'environnement (secrets GitHub en CI), jamais commitée.
val eveilKeystorePath = System.getenv("EVEIL_KEYSTORE_FILE")?.trim().orEmpty()
val eveilKeystorePassword = System.getenv("EVEIL_KEYSTORE_PASSWORD").orEmpty()
val eveilKeystoreAlias = System.getenv("EVEIL_KEY_ALIAS")?.takeIf { it.isNotBlank() } ?: "eveil"
val hasEveilSigning = eveilKeystorePath.isNotEmpty() && eveilKeystorePassword.isNotEmpty() && file(eveilKeystorePath).exists()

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
        if (hasEveilSigning) {
            create("eveil") {
                storeFile = file(eveilKeystorePath)
                storePassword = eveilKeystorePassword
                keyAlias = eveilKeystoreAlias
                keyPassword = eveilKeystorePassword
            }
        }
    }

    buildTypes {
        debug {
            // Sans clé fournie (build local), Android utilise sa clé debug par défaut.
            if (hasEveilSigning) signingConfig = signingConfigs.getByName("eveil")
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
