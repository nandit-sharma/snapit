import React, { useEffect } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { colors, spacing, typography, radii, shadows } from '../src/theme';
import { ShieldCheck, GraduationCap, Sparkles, Wrench, Search } from 'lucide-react-native';
import { Button } from '../src/components/Button';
import { recoverPendingCameraSession } from '../src/services/pendingImage';

export default function IndexScreen() {
  const router = useRouter();
  const { user, role, isLoading } = useAuth();

  useEffect(() => {
    if (!isLoading) {
      if (user && role === 'student') {
        (async () => {
          try {
            const recovered = await recoverPendingCameraSession();

            if (recovered.target === 'lost-found-chat') {
              router.replace('/(student)/lost-found-chat');
              return;
            }
            if (recovered.target === 'lost-found-report') {
              const t = recovered.reportType === 'found' ? 'found' : 'lost';
              router.replace(`/lost-found/report?type=${t}` as any);
              return;
            }
            if (recovered.target === 'complaint' || recovered.uri) {
              router.replace('/(student)/submit');
              return;
            }
          } catch (e) {
            console.warn('[SnapIT] Error checking pending session:', e);
          }

          router.replace('/(student)/home');
        })();
      } else if (user && role === 'admin') {
        router.replace('/(admin)/analytics');
      }
    }
  }, [user, role, isLoading]);

  if (isLoading) {
    return (
      <View style={styles.centerContainer}>
        <View style={styles.loadingBadge}>
          <Text style={styles.logoBadgeText}>SnapIT</Text>
        </View>
        <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: spacing.lg }} />
        <Text style={styles.loadingText}>Connecting to Campus Services...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.topDecor} />
      <View style={styles.content}>
        <View style={styles.brandingBox}>
          <View style={styles.logoBadge}>
            <Sparkles size={16} color="#93C5FD" />
            <Text style={styles.logoBadgeText}>SnapIT</Text>
          </View>
          <Text style={styles.title}>Intelligent Campus Service Platform</Text>
          <Text style={styles.subtitle}>
            Unified campus maintenance complaints & AI-powered Lost & Found recovery
          </Text>

          <View style={styles.pillarRow}>
            <View style={styles.pillarChip}>
              <Wrench size={13} color={colors.primary} />
              <Text style={styles.pillarText}>Campus Complaints</Text>
            </View>
            <View style={[styles.pillarChip, { backgroundColor: colors.tealBg, borderColor: colors.tealSoft }]}>
              <Search size={13} color={colors.tealDark} />
              <Text style={[styles.pillarText, { color: colors.tealDark }]}>AI Lost & Found</Text>
            </View>
          </View>
        </View>

        <View style={styles.actionsCard}>
          <Text style={styles.cardHeader}>Choose Your Portal</Text>

          <Button
            title="Student Portal"
            variant="primary"
            icon={<GraduationCap size={20} color="#FFFFFF" />}
            onPress={() => router.push('/(auth)/student-login')}
            style={styles.portalButton}
          />

          <Button
            title="Admin & Facilities Portal"
            variant="secondary"
            icon={<ShieldCheck size={20} color={colors.primaryDark} />}
            onPress={() => router.push('/(auth)/admin-login')}
            style={styles.adminButton}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topDecor: {
    position: 'absolute',
    top: -120,
    left: -60,
    right: -60,
    height: 280,
    borderBottomLeftRadius: 160,
    borderBottomRightRadius: 160,
    backgroundColor: colors.primarySoft,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  loadingBadge: {
    backgroundColor: colors.primaryDark,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radii.lg,
  },
  loadingText: {
    marginTop: spacing.md,
    color: colors.textSecondary,
    fontSize: typography.sizes.sm,
  },
  content: {
    flex: 1,
    paddingHorizontal: spacing.xxl,
    justifyContent: 'center',
  },
  brandingBox: {
    alignItems: 'center',
    marginBottom: spacing.xxl,
  },
  logoBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.primaryDark,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.lg,
    marginBottom: spacing.lg,
    ...shadows.md,
  },
  logoBadgeText: {
    color: colors.textInverse,
    fontSize: typography.sizes.xxl,
    fontWeight: typography.weights.bold,
    letterSpacing: 1.2,
  },
  title: {
    fontSize: typography.sizes.xl + 2,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: spacing.xs + 2,
  },
  subtitle: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 320,
    marginBottom: spacing.md,
  },
  pillarRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  pillarChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  pillarText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.primary,
  },
  actionsCard: {
    backgroundColor: colors.surface,
    padding: spacing.xl,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.md,
  },
  cardHeader: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  portalButton: {
    marginBottom: spacing.md,
  },
  adminButton: {
    marginBottom: 0,
  },
});
