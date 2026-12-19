plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val appOrigin = (project.findProperty("APP_ORIGIN") as String?)
    ?.trim()
    ?.takeIf { it.startsWith("https://") }
    ?: "https://log.uksev.co.uk"

android {
    namespace = "uk.co.uksev.timesheet"
    compileSdk = 35

    defaultConfig {
        applicationId = "uk.co.uksev.timesheet"
        minSdk = 26
        targetSdk = 35
        versionCode = 20000
        versionName = "2.0.0"

        buildConfigField("String", "APP_ORIGIN", "\"$appOrigin\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        // Unsigned release APK by default; sign locally on Panda's terminal via scripts/sign-local.sh.
        release {
            isMinifyEnabled = true
            isShrinkResources = true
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
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
