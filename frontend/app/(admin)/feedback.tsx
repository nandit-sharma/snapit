import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { complaintService } from '../../src/services/complaintService';
import { Department } from '../../src/types';
import { Header } from '../../src/components/Header';
import { AdminFeedbackPanel } from '../../src/components/AdminFeedbackPanel';
import { colors } from '../../src/theme';

export default function AdminFeedbackScreen() {
  const [departments, setDepartments] = useState<Department[]>([]);

  useFocusEffect(
    useCallback(() => {
      complaintService.getDepartments().then(setDepartments).catch(() => {});
    }, [])
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title="AI Feedback Review"
        subtitle="Verify student feedback & submit authoritative corrections"
      />
      <AdminFeedbackPanel departments={departments} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
});
