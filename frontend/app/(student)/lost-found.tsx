import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  RefreshControl,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Search,
  Bot,
  Camera,
  PlusCircle,
  Sparkles,
  AlertCircle,
} from 'lucide-react-native';
import { lostFoundService } from '../../src/services/lostFoundService';
import { LostFoundItem } from '../../src/types';
import { Header } from '../../src/components/Header';
import { Input } from '../../src/components/Input';
import { EmptyState } from '../../src/components/EmptyState';
import { LostFoundItemCard } from '../../src/components/LostFoundItemCard';
import { colors, radii, spacing, typography } from '../../src/theme';

const CATEGORIES = [
  'all',
  'Electronics',
  'Keys & ID Cards',
  'Bags & Wallets',
  'Bottles & Accessories',
  'Books & Stationery',
  'Clothing & Eyewear',
  'Other',
];

export default function LostFoundHubScreen() {
  const router = useRouter();

  const [tab, setTab] = useState<'browse' | 'mine'>('browse');
  const [foundItems, setFoundItems] = useState<LostFoundItem[]>([]);
  const [myItems, setMyItems] = useState<LostFoundItem[]>([]);
  const [matchCount, setMatchCount] = useState(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadData = async () => {
    setErrorMsg('');
    try {
      const [found, mine, matches] = await Promise.all([
        lostFoundService.browseFoundItems({
          search: searchQuery,
          category: selectedCategory,
        }),
        lostFoundService.getMyItems(),
        lostFoundService.getMyMatches(),
      ]);
      setFoundItems(found);
      setMyItems(mine.items || []);
      setMatchCount(matches.potential_matches.length);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load Lost & Found items.');
    } finally {
      setLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [selectedCategory])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  const visibleList =
    tab === 'browse'
      ? foundItems.filter((item) => {
          if (!searchQuery.trim()) return true;
          const q = searchQuery.toLowerCase();
          return (
            item.item_name.toLowerCase().includes(q) ||
            (item.description || '').toLowerCase().includes(q) ||
            (item.color || '').toLowerCase().includes(q) ||
            (item.brand || '').toLowerCase().includes(q) ||
            (item.location || '').toLowerCase().includes(q)
          );
        })
      : myItems.filter((item) => {
          if (selectedCategory !== 'all' && item.category !== selectedCategory) return false;
          if (!searchQuery.trim()) return true;
          const q = searchQuery.toLowerCase();
          return (
            item.item_name.toLowerCase().includes(q) ||
            (item.location || '').toLowerCase().includes(q)
          );
        });

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title="Lost & Found"
        subtitle="Browse items, report belongings, or track matches"
        rightAction={
          <TouchableOpacity
            onPress={() => router.push('/lost-found/matches')}
            style={styles.matchesPillBtn}
          >
            <Sparkles size={13} color="#FFFFFF" />
            <Text style={styles.matchesPillText}>Matches ({matchCount})</Text>
          </TouchableOpacity>
        }
      />

      {/* Quick Action Strip */}
      <View style={styles.quickStrip}>
        <TouchableOpacity
          style={[styles.quickChip, { backgroundColor: colors.tealDark }]}
          onPress={() => router.push('/(student)/lost-found-chat')}
        >
          <Bot size={14} color="#FFFFFF" />
          <Text style={styles.quickChipTextLight}>AI Chatbot</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.quickChip, { backgroundColor: colors.amberBg, borderWidth: 1, borderColor: '#FDE68A' }]}
          onPress={() => router.push('/lost-found/report?type=lost')}
        >
          <PlusCircle size={14} color={colors.amber} />
          <Text style={[styles.quickChipTextDark, { color: '#92400E' }]}>Report Lost</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.quickChip, { backgroundColor: colors.tealBg, borderWidth: 1, borderColor: '#99F6E4' }]}
          onPress={() => router.push('/lost-found/report?type=found')}
        >
          <Camera size={14} color={colors.tealDark} />
          <Text style={[styles.quickChipTextDark, { color: colors.tealDark }]}>Report Found</Text>
        </TouchableOpacity>
      </View>

      {/* Segmented Switcher */}
      <View style={styles.segmentWrap}>
        <TouchableOpacity
          onPress={() => setTab('browse')}
          style={[styles.segmentBtn, tab === 'browse' && styles.segmentBtnActive]}
        >
          <Text style={[styles.segmentText, tab === 'browse' && styles.segmentTextActive]}>
            Browse Found ({foundItems.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setTab('mine')}
          style={[styles.segmentBtn, tab === 'mine' && styles.segmentBtnActive]}
        >
          <Text style={[styles.segmentText, tab === 'mine' && styles.segmentTextActive]}>
            My Reports ({myItems.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Search + Category Chips */}
      <View style={styles.filterHeader}>
        <Input
          placeholder="Search item, color, brand, location..."
          value={searchQuery}
          onChangeText={setSearchQuery}
          leftIcon={<Search size={17} color={colors.textTertiary} />}
          style={{ height: 40 }}
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: -4 }}>
          {CATEGORIES.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <TouchableOpacity
                key={cat}
                onPress={() => setSelectedCategory(cat)}
                style={[styles.catChip, active && styles.catChipActive]}
              >
                <Text style={[styles.catChipText, active && styles.catChipTextActive]}>
                  {cat === 'all' ? 'All Categories' : cat}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {errorMsg ? (
        <View style={styles.errBox}>
          <AlertCircle size={15} color={colors.error} />
          <Text style={styles.errText}>{errorMsg}</Text>
        </View>
      ) : null}

      {loading && !refreshing ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={colors.tealDark} />
          <Text style={styles.loadingText}>Loading Lost & Found listings...</Text>
        </View>
      ) : (
        <FlatList
          data={visibleList}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <LostFoundItemCard
              item={item}
              onPress={() => router.push(`/lost-found/item/${item.id}` as any)}
            />
          )}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.tealDark]} />
          }
          ListEmptyComponent={
            <EmptyState
              title={tab === 'browse' ? 'No found items listed' : 'No reports submitted yet'}
              description={
                tab === 'browse'
                  ? 'Try clearing your search or category filter, or use AI Chatbot to report a lost item.'
                  : 'Report a lost or found item using AI Chatbot or the structured form.'
              }
              actionTitle="Open AI Chatbot"
              onAction={() => router.push('/(student)/lost-found-chat')}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  matchesPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.aiBadge,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: 6,
    borderRadius: radii.full,
  },
  matchesPillText: { fontSize: 11, fontWeight: typography.weights.bold, color: '#FFFFFF' },
  quickStrip: {
    flexDirection: 'row',
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  quickChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: radii.md,
  },
  quickChipTextLight: { fontSize: 11, fontWeight: typography.weights.bold, color: '#FFFFFF' },
  quickChipTextDark: { fontSize: 11, fontWeight: typography.weights.bold },
  segmentWrap: {
    flexDirection: 'row',
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: radii.sm,
    alignItems: 'center',
  },
  segmentBtnActive: { backgroundColor: colors.surface },
  segmentText: { fontSize: 12, fontWeight: typography.weights.semibold, color: colors.textSecondary },
  segmentTextActive: { color: colors.primary, fontWeight: typography.weights.bold },
  filterHeader: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  catChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: spacing.xs,
  },
  catChipActive: { backgroundColor: colors.tealDark, borderColor: colors.tealDark },
  catChipText: { fontSize: 11, color: colors.textSecondary, fontWeight: typography.weights.medium },
  catChipTextActive: { color: '#FFFFFF', fontWeight: typography.weights.bold },
  errBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.severityCriticalBg,
  },
  errText: { flex: 1, fontSize: 12, color: colors.error },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  loadingText: { fontSize: typography.sizes.sm, color: colors.textSecondary },
  listContent: { padding: spacing.md, paddingBottom: spacing.xxxl },
});
