<script setup lang="ts">
import UApp from "@nuxt/ui/components/App.vue";
import AppShell from "./components/AppShell.vue";
import LocalFilesPanel from "./features/local-files/LocalFilesPanel.vue";
import DownloadsPanel from "./features/downloads/DownloadsPanel.vue";
</script>

<template>
    <UApp>
        <AppShell title="EdgeTX Configurator">
            <LocalFilesPanel />
            <DownloadsPanel />
        </AppShell>
    </UApp>
</template>
