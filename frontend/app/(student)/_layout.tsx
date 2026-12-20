import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import {
  LayoutDashboard,
  FileText,
  ScanLine,
  PackageSearch,
  User,
} from 'lucide-react-native';
import { colors, shadows, typography } from '../../src/theme';

export default function StudentLayout() {
  const router = useRouter();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textTertiary,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          height: Platform.OS === 'ios' ? 84 : 70,
          paddingBottom: Platform.OS === 'ios' ? 22 : 10,
          paddingTop: 8,
          ...shadows.md,
        },
        tabBarLabelStyle: {
          fontSize: 10.5,
          fontWeight: typography.weights.semibold,
        },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ color, size }) => <LayoutDashboard size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="complaints"
        options={{
          title: 'Complaints',
          tabBarIcon: ({ color, size }) => <FileText size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="submit"
        options={{
          title: 'Report',
          tabBarButton: ({ accessibilityState }) => {
            const focused = Boolean(accessibilityState?.selected);
            return (
              <TouchableOpacity
                activeOpacity={0.88}
                onPress={() => router.push('/(student)/submit')}
                style={styles.centerButtonWrap}
                accessibilityRole="button"
                accessibilityLabel="Report an Issue"
              >
                <View style={[styles.bubbleOuter, focused && styles.bubbleOuterFocused]}>
                  <View style={[styles.bubbleInner, focused && styles.bubbleInnerFocused]}>
                    <ScanLine size={26} color="#FFFFFF" strokeWidth={2.4} />
                  </View>
                </View>
                <Text style={[styles.bubbleLabel, focused && styles.bubbleLabelFocused]}>
                  Report
                </Text>
              </TouchableOpacity>
            );
          },
        }}
      />
      <Tabs.Screen
        name="lost-found"
        options={{
          title: 'Lost & Found',
          tabBarIcon: ({ color, size }) => <PackageSearch size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, size }) => <User size={size - 2} color={color} />,
        }}
      />
      {/* Keep AI Chatbot accessible via router.push while keeping a clean 5-slot Paytm-style dock */}
      <Tabs.Screen
        name="lost-found-chat"
        options={{
          href: null,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  centerButtonWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: Platform.OS === 'ios' ? 20 : 8,
  },
  bubbleOuter: {
    position: 'absolute',
    top: -26,
    width: 66,
    height: 66,
    borderRadius: 33,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.lg,
  },
  bubbleOuterFocused: {
    borderColor: '#93C5FD',
  },
  bubbleInner: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#60A5FA',
  },
  bubbleInnerFocused: {
    backgroundColor: colors.primaryLight,
    borderColor: '#DBEAFE',
  },
  bubbleLabel: {
    fontSize: 10.5,
    fontWeight: typography.weights.bold,
    color: colors.primary,
    marginTop: 2,
  },
  bubbleLabelFocused: {
    color: colors.primaryLight,
  },
});
