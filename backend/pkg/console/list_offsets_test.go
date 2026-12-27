// Copyright 2026 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

package console

import (
	"log/slog"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/twmb/franz-go/pkg/kerr"
	"github.com/twmb/franz-go/pkg/kfake"
	"github.com/twmb/franz-go/pkg/kmsg"

	"github.com/redpanda-data/console/backend/pkg/testutil"
)

// Callers read offset -1 without an error as "no record after this timestamp", so a partition the
// broker rejected has to carry its error.
func TestListOffsets_ReportsPartitionErrors(t *testing.T) {
	const topicName = "orders"
	fakeCluster, err := kfake.NewCluster(kfake.NumBrokers(1), kfake.SeedTopics(2, topicName))
	require.NoError(t, err)
	t.Cleanup(fakeCluster.Close)

	fakeCluster.ControlKey(int16(kmsg.ListOffsets), func(req kmsg.Request) (kmsg.Response, error, bool) {
		fakeCluster.KeepControl()
		listReq, ok := req.(*kmsg.ListOffsetsRequest)
		require.True(t, ok)
		res, ok := req.ResponseKind().(*kmsg.ListOffsetsResponse)
		require.True(t, ok)
		for _, reqTopic := range listReq.Topics {
			resTopic := kmsg.NewListOffsetsResponseTopic()
			resTopic.Topic = reqTopic.Topic
			for _, reqPartition := range reqTopic.Partitions {
				resPartition := kmsg.NewListOffsetsResponseTopicPartition()
				resPartition.Partition = reqPartition.Partition
				resPartition.Offset = 42
				if reqPartition.Partition == 1 {
					resPartition.Offset = -1
					resPartition.ErrorCode = kerr.TopicAuthorizationFailed.Code
				}
				resTopic.Partitions = append(resTopic.Partitions, resPartition)
			}
			res.Topics = append(res.Topics, resTopic)
		}
		return res, nil, true
	})

	kafkaCl, _ := testutil.CreateClients(t, fakeCluster.ListenAddrs())
	t.Cleanup(kafkaCl.Close)

	svc := Service{logger: slog.New(slog.DiscardHandler)}
	offsets := svc.listOffsets(t.Context(), kafkaCl, map[string][]int32{topicName: {0, 1}}, 1_700_000_000_000)

	assert.Equal(t, int64(42), offsets[topicName][0].Offset)
	assert.Empty(t, offsets[topicName][0].Error)
	assert.Equal(t, int64(-1), offsets[topicName][1].Offset)
	assert.Contains(t, offsets[topicName][1].Error, "TOPIC_AUTHORIZATION_FAILED")
}
