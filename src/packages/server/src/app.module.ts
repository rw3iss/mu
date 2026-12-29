import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AdminModule } from './admin/admin.module.js';
import { ApiAccessModule } from './api-access/api-access.module.js';
import { AudioProfilesModule } from './audio-profiles/audio-profiles.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BookmarksModule } from './bookmarks/bookmarks.module.js';
import { CacheModule } from './cache/cache.module.js';
import { CommentsModule } from './comments/comments.module.js';
import { CommonModule } from './common/common.module.js';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard.js';
import { RequireActionGuard } from './common/guards/require-action.guard.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { LastSeenInterceptor } from './common/interceptors/last-seen.interceptor.js';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { EmailModule } from './email/email.module.js';
import { EmbeddingsModule } from './embeddings/embeddings.module.js';
import { EventsModule } from './events/events.module.js';
import { FavoritesModule } from './favorites/favorites.module.js';
import { FeaturesModule } from './features/features.module.js';
import { FeedbackModule } from './feedback/feedback.module.js';
import { FilesystemModule } from './filesystem/filesystem.module.js';
import { GroupingModule } from './grouping/grouping.module.js';
import { HealthModule } from './health/health.module.js';
import { HelpModule } from './help/help.module.js';
import { ImdbDatasetsModule } from './imdb-datasets/imdb-datasets.module.js';
import { JobModule } from './jobs/job.module.js';
import { LibraryModule } from './library/library.module.js';
import { LlmModule } from './llm/llm.module.js';
import { MediaModule } from './media/media.module.js';
import { MetadataModule } from './metadata/metadata.module.js';
import { MoviesModule } from './movies/movies.module.js';
import { MusicDiscoveryModule } from './music/discovery/music-discovery.module.js';
import { MusicModule } from './music/music.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PeopleModule } from './people/people.module.js';
import { PluginModule } from './plugins/plugin.module.js';
import { ProfileModule } from './profile/profile.module.js';
import { ProvidersModule } from './providers/providers.module.js';
import { RecommendationsModule } from './recommendations/recommendations.module.js';
import { RemoteModule } from './remote/remote.module.js';
import { SchedulerModule } from './scheduler/scheduler.module.js';
import { SearchModule } from './search/search.module.js';
import { SeoModule } from './seo/seo.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { ShareLinksModule } from './share-links/share-links.module.js';
import { SharedSessionsModule } from './shared-sessions/shared-sessions.module.js';
import { SharingModule } from './sharing/sharing.module.js';
import { SoundtrackModule } from './soundtrack/soundtrack.module.js';
import { MemoryCacheModule } from './stream/memory-cache/memory-cache.module.js';
import { StreamModule } from './stream/stream.module.js';
import { ThemesModule } from './themes/themes.module.js';
import { UploadsModule } from './uploads/uploads.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
	imports: [
		ConfigModule,
		DatabaseModule,
		CommonModule,
		CacheModule,
		AuthModule,
		ApiAccessModule,
		HelpModule,
		UsersModule,
		EventsModule,
		FeaturesModule,
		SchedulerModule,
		JobModule,
		HealthModule,
		LibraryModule,
		MoviesModule,
		MusicModule,
		MusicDiscoveryModule,
		MetadataModule,
		MediaModule,
		StreamModule,
		PluginModule,
		BookmarksModule,
		ProvidersModule,
		EmbeddingsModule,
		LlmModule,
		RecommendationsModule,
		RemoteModule,
		SettingsModule,
		ShareLinksModule,
		SharingModule,
		FilesystemModule,
		AdminModule,
		AudioProfilesModule,
		ThemesModule,
		GroupingModule,
		PeopleModule,
		FavoritesModule,
		UploadsModule,
		MemoryCacheModule,
		ProfileModule,
		EmailModule,
		FeedbackModule,
		SearchModule,
		SeoModule,
		ImdbDatasetsModule,
		CommentsModule,
		NotificationsModule,
		SoundtrackModule,
		SharedSessionsModule,
	],
	providers: [
		{
			provide: APP_GUARD,
			useClass: JwtAuthGuard,
		},
		{
			provide: APP_GUARD,
			useClass: RolesGuard,
		},
		{
			provide: APP_GUARD,
			useClass: RequireActionGuard,
		},
		{
			provide: APP_INTERCEPTOR,
			useClass: LastSeenInterceptor,
		},
	],
})
export class AppModule {}
